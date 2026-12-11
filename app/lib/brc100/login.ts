'use client'

import {
  BSM,
  BigNumber,
  PublicKey,
  Signature,
  Utils,
} from '@bsv/sdk'
import {
  BRC100_AUTH_KEY_ID,
  BRC100_AUTH_PROTOCOL_ID,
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

function toCompactBsmBase64(
  derSig: number[],
  pubKeyHex: string,
  hashBuf: number[]
): string {
  const publicKey = PublicKey.fromString(pubKeyHex)
  const signature = Signature.fromDER(derSig)
  const recovery = signature.CalculateRecoveryFactor(
    publicKey,
    new BigNumber(hashBuf)
  )
  return signature.toCompact(recovery, true, 'base64') as string
}

/**
 * Re-login only when HandCash Desktop's active identity is not the session.
 * Same wallet returns null and does not ask for a signature.
 */
export async function loginIfWalletChanged(
  currentIdentityKey: string | null
): Promise<Brc100LoginResult | null> {
  const current = currentIdentityKey?.trim().toLowerCase() ?? ''
  if (!current) return null

  const { readConnectedIdentityPublicKey } = await import('@/app/lib/brc100/client')
  const live = await readConnectedIdentityPublicKey()
  if (!live || live.trim().toLowerCase() === current) return null
  return loginWithBrc100()
}

/** Connect BRC-100, sign a server challenge, and establish the app session. */
export async function loginWithBrc100(): Promise<Brc100LoginResult> {
  const connection = await connectBrc100Wallet()

  // Lazy-load @1sat/actions so AuthContext SSR does not pull @1sat/wallet/fflate.
  const { syncPublishedBapProfile } = await import(
    '@/app/lib/brc100/bap-profile'
  )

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
  // Prove control of the current BAP signing key (identity-{N} after publish),
  // identity-0 when rotated, and the BRC-100 master identityKey.
  const keyID = await resolveBapSigningKeyId()
  const isRotated = keyID !== BRC100_BAP_KEY_ID

  const [
    { signature: derSig },
    { publicKey: pubKeyHex },
    { signature: identityDerSig },
    rootProof,
  ] = await Promise.all([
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
    wallet.createSignature({
      data: message,
      protocolID: BRC100_AUTH_PROTOCOL_ID,
      keyID: BRC100_AUTH_KEY_ID,
      counterparty: 'anyone',
    }),
    isRotated
      ? Promise.all([
          wallet.createSignature({
            hashToDirectlySign: hashBuf,
            protocolID: BRC100_BAP_PROTOCOL_ID,
            keyID: BRC100_BAP_KEY_ID,
            counterparty: 'self',
          }),
          wallet.getPublicKey({
            protocolID: BRC100_BAP_PROTOCOL_ID,
            keyID: BRC100_BAP_KEY_ID,
            counterparty: 'self',
            forSelf: true,
          }),
        ])
      : Promise.resolve(null),
  ])

  const compactBase64 = toCompactBsmBase64(derSig, pubKeyHex, hashBuf)
  const identitySignature = Utils.toBase64(identityDerSig)

  const verifyPayload: Record<string, unknown> = {
    challenge,
    publicKey: pubKeyHex,
    signature: compactBase64,
    paymentAddress: connection.paymentAddress,
    identityPublicKey: connection.identityPublicKey,
    identitySignature,
  }

  if (rootProof) {
    const [{ signature: rootDerSig }, { publicKey: rootPubKeyHex }] = rootProof
    verifyPayload.rootPublicKey = rootPubKeyHex
    verifyPayload.rootSignature = toCompactBsmBase64(
      rootDerSig,
      rootPubKeyHex,
      hashBuf
    )
  }

  const verifyRes = await fetch('/api/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(verifyPayload),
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

  // Best-effort: published 1Sat name/avatar for this login, BAP id onto the cookie.
  try {
    const synced = await syncPublishedBapProfile()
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
