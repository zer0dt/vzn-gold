'use client'

import {
  BSM,
  BigNumber,
  PublicKey,
  Signature,
  Utils,
} from '@bsv/sdk'
import {
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'
import {
  connectBrc100Wallet,
  type Brc100Connection,
} from '@/app/lib/brc100/client'
import { resolveBapSigningKeyId } from '@/app/lib/brc100/onesat-context'

export type Brc100LoginResult = {
  connection: Brc100Connection
  user: {
    id: string
    ownerAddress: string
    identityPublicKey: string | null
    bapId: string | null
  }
  profile: {
    username: string | null
    avatar_url: string | null
    owner_address: string | null
    payment_address: string | null
    bap_id: string | null
  }
}

/**
 * Connect BRC-100, sign a server challenge with the BAP identity key,
 * and establish an httpOnly app session (no Supabase Auth).
 */
export async function loginWithBrc100(): Promise<Brc100LoginResult> {
  const connection = await connectBrc100Wallet()

  // Lazy-load @1sat/actions so AuthContext SSR does not pull @1sat/wallet/fflate.
  const { computeOwnBapId, syncBapProfileToSupabase } = await import(
    '@/app/lib/brc100/bap-profile'
  )

  let bapId: string | null = null
  try {
    bapId = await computeOwnBapId()
  } catch (error) {
    console.warn('[brc100] computeBapId failed during login:', error)
  }

  const challengeRes = await fetch('/api/auth/challenge')
  if (!challengeRes.ok) {
    throw new Error('Failed to fetch login challenge')
  }
  const { challenge } = (await challengeRes.json()) as { challenge?: string }
  if (!challenge) {
    throw new Error('Login challenge missing')
  }

  const wallet = connection.wallet
  const message = Utils.toArray(`VZN.gold login\n${challenge}`, 'utf8')
  const hashBuf = BSM.magicHash(message)
  // Prove control of the current BAP signing key (identity-{N} after publish).
  const keyID = await resolveBapSigningKeyId()

  const [{ signature: derSig }, { publicKey: pubKeyHex }, { publicKey: rootPubKeyHex }] =
    await Promise.all([
      wallet.createSignature({
        hashToDirectlySign: hashBuf,
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID,
        counterparty: 'self',
      }),
      wallet.getPublicKey({
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID,
        counterparty: 'self',
        forSelf: true,
      }),
      // Profile owner stays identity-0 (BAP ID root) so login key rotation
      // does not create a new profile / diverge from connectBrc100Wallet.
      wallet.getPublicKey({
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID: BRC100_BAP_KEY_ID,
        counterparty: 'self',
        forSelf: true,
      }),
    ])

  const publicKey = PublicKey.fromString(pubKeyHex)
  const signature = Signature.fromDER(derSig)
  const recovery = signature.CalculateRecoveryFactor(
    publicKey,
    new BigNumber(hashBuf)
  )
  const compactBase64 = signature.toCompact(recovery, true, 'base64') as string
  const ownerAddress = PublicKey.fromString(rootPubKeyHex).toAddress()

  const verifyRes = await fetch('/api/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challenge,
      publicKey: pubKeyHex,
      signature: compactBase64,
      ownerAddress,
      paymentAddress: connection.paymentAddress,
      identityPublicKey: connection.identityPublicKey,
      bapId,
    }),
  })

  if (!verifyRes.ok) {
    const err = await verifyRes.json().catch(() => ({}))
    throw new Error(
      (err as { error?: string }).error || 'Wallet login verification failed'
    )
  }

  const data = (await verifyRes.json()) as {
    user: Brc100LoginResult['user']
    profile: Brc100LoginResult['profile']
  }

  // Best-effort: pull on-chain ALIAS into Supabase for sidebar/feed.
  try {
    const synced = await syncBapProfileToSupabase()
    if (synced) {
      data.user.bapId = synced.bapId
      if (synced.username) data.profile.username = synced.username
      if (synced.avatar_url) data.profile.avatar_url = synced.avatar_url
      data.profile.bap_id = synced.bapId
    }
  } catch (error) {
    console.warn('[brc100] BAP profile sync after login skipped:', error)
  }

  return {
    connection,
    user: data.user,
    profile: data.profile,
  }
}
