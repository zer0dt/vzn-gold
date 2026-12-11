'use client'

import {
  BigNumber,
  ECDSA,
  Hash,
  P2PKH,
  PublicKey,
  Signature,
  Transaction,
  TransactionSignature,
  UnlockingScript,
} from '@bsv/sdk'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import {
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
  BRC100_FUNDING_KEY_ID,
  BRC100_FUNDING_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'
import {
  retryDirectSweepInternalize,
  savePendingDirectSweep,
  type PendingDirectSweepRecord,
} from '@/app/lib/brc100/funding'
import { resolveBapSigningKeyId } from '@/app/lib/brc100/onesat-context'

const SIGHASH_TYPE =
  TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID
const BRC29_PROTOCOL_ID: [2, string] = [2, '3241645161d8']

export type CreatorRewardUtxo = {
  txid: string
  vout: number
  satoshis: number
  address: string
  postTxid: string
  blockHeight: number
  lockerAddress?: string | null
  lockerBapId?: string | null
  lockerName?: string | null
}

export type CreatorRewardsSummary = {
  primaryAddress: string
  addresses: string[]
  totalSatoshis: number
  utxoCount: number
  utxos: CreatorRewardUtxo[]
}

export type CreatorSweepResult = {
  txid: string
  inputCount: number
  outputSatoshis: number
  feeSatoshis: number
  internalized: boolean
  internalizeError?: string
}

type DerivedCreatorKey = {
  address: string
  publicKeyHex: string
  protocolID: [1 | 2, string]
  keyID: string
}

function randomBase64Nonce(byteLen = 16): string {
  const bytes = new Uint8Array(byteLen)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < byteLen; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256)
    }
  }
  return Buffer.from(bytes).toString('base64')
}

async function deriveKeyInfo(
  protocolID: [1 | 2, string],
  keyID: string
): Promise<DerivedCreatorKey | null> {
  const wallet = getBrc100WalletClient()
  try {
    const { publicKey } = await wallet.getPublicKey({
      protocolID,
      keyID,
      counterparty: 'self',
      forSelf: true,
    })
    if (!publicKey) return null
    const address = PublicKey.fromString(publicKey).toAddress()
    return {
      address,
      publicKeyHex: publicKey,
      protocolID,
      keyID,
    }
  } catch {
    return null
  }
}

/**
 * Resolves all BRC-100 derived addresses that may receive creator-fee payouts
 * or $VZN tokens for the signed-in user: the full BAP rotation chain
 * (`identity-0` .. `identity-N` up to the current active signing key) plus the
 * mint-funding key.
 */
export async function getBrc100CreatorKeys(): Promise<Map<string, DerivedCreatorKey>> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const currentBapKeyId = await resolveBapSigningKeyId()
  const bapKeyIds = new Set<string>([BRC100_BAP_KEY_ID])
  const match = /^identity-(\d+)$/.exec(currentBapKeyId)
  if (match) {
    const maxIndex = Math.min(Number(match[1]), 20)
    for (let i = 0; i <= maxIndex; i += 1) {
      bapKeyIds.add(`identity-${i}`)
    }
  }
  if (currentBapKeyId) {
    bapKeyIds.add(currentBapKeyId)
  }

  const derivations: Array<Promise<DerivedCreatorKey | null>> = [
    ...Array.from(bapKeyIds).map((keyId) => deriveKeyInfo(BRC100_BAP_PROTOCOL_ID, keyId)),
    deriveKeyInfo(BRC100_FUNDING_PROTOCOL_ID, BRC100_FUNDING_KEY_ID),
  ]

  const results = await Promise.all(derivations)
  const map = new Map<string, DerivedCreatorKey>()
  for (const item of results) {
    if (item && !map.has(item.address)) {
      map.set(item.address, item)
    }
  }
  return map
}

export async function fetchBrc100CreatorRewards(): Promise<CreatorRewardsSummary> {
  const keyMap = await getBrc100CreatorKeys()
  const addresses = Array.from(keyMap.keys())
  if (addresses.length === 0) {
    return {
      primaryAddress: '',
      addresses: [],
      totalSatoshis: 0,
      utxoCount: 0,
      utxos: [],
    }
  }

  const res = await fetch(
    `/api/overlay/creator-rewards?address=${encodeURIComponent(addresses.join(','))}`,
    { cache: 'no-store' }
  )
  const body = (await res.json().catch(() => ({}))) as {
    totalSatoshis?: number
    utxoCount?: number
    utxos?: CreatorRewardUtxo[]
    error?: string
  }
  if (!res.ok) {
    throw new Error(body.error || `Failed to load creator rewards (${res.status})`)
  }

  const utxos = Array.isArray(body.utxos) ? body.utxos : []
  return {
    primaryAddress: addresses[0],
    addresses,
    totalSatoshis:
      typeof body.totalSatoshis === 'number'
        ? body.totalSatoshis
        : utxos.reduce((sum, u) => sum + u.satoshis, 0),
    utxoCount: typeof body.utxoCount === 'number' ? body.utxoCount : utxos.length,
    utxos,
  }
}

/**
 * Sweeps unspent overlay-verified creator-fee UTXOs into the user's main
 * BRC-100 wallet balance via BRC-29 `wallet payment` internalization.
 */
export async function sweepCreatorRewardsToMainWallet(
  utxos: CreatorRewardUtxo[],
  onStatus?: (status: string) => void
): Promise<CreatorSweepResult> {
  const cleanUtxos = utxos.filter(
    (u) =>
      /^[0-9a-f]{64}$/i.test(u.txid.trim()) &&
      Number.isInteger(u.vout) &&
      u.vout >= 0 &&
      Number.isFinite(u.satoshis) &&
      u.satoshis > 0 &&
      typeof u.address === 'string' &&
      u.address.trim().length > 0
  )
  if (cleanUtxos.length === 0) {
    throw new Error('No unspent creator rewards to sweep')
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  onStatus?.('Deriving BRC-29 wallet receive key…')
  const [{ publicKey: identityKey }, keyMap] = await Promise.all([
    wallet.getPublicKey({ identityKey: true }),
    getBrc100CreatorKeys(),
  ])
  if (!identityKey) {
    throw new Error('Could not read BRC-100 wallet identity public key')
  }

  // Verify we hold signing keys for every UTXO before building the tx.
  for (const utxo of cleanUtxos) {
    if (!keyMap.has(utxo.address)) {
      throw new Error(`No BRC-100 signing key found for creator address ${utxo.address}`)
    }
  }

  const derivationPrefix = randomBase64Nonce(16)
  const derivationSuffix = randomBase64Nonce(16)
  const brc29KeyID = `${derivationPrefix} ${derivationSuffix}`

  const [{ publicKey: pubForSelf }, { publicKey: pubForCounterparty }] =
    await Promise.all([
      wallet.getPublicKey({
        protocolID: BRC29_PROTOCOL_ID,
        keyID: brc29KeyID,
        counterparty: identityKey,
        forSelf: true,
      }),
      wallet.getPublicKey({
        protocolID: BRC29_PROTOCOL_ID,
        keyID: brc29KeyID,
        counterparty: identityKey,
        forSelf: false,
      }),
    ])

  if (!pubForSelf || pubForSelf !== pubForCounterparty) {
    throw new Error(
      'BRC-29 self-payment key derivation mismatch — aborted before broadcast'
    )
  }

  const receiveAddress = PublicKey.fromString(pubForSelf).toAddress()
  const receiveLockingScript = new P2PKH().lock(receiveAddress)

  const totalInputSatoshis = cleanUtxos.reduce((sum, u) => sum + u.satoshis, 0)
  const estimatedBytes = 10 + cleanUtxos.length * 149 + 34
  const feeSatoshis = Math.max(100, Math.ceil((estimatedBytes / 1000) * 100))
  const outputSatoshis = totalInputSatoshis - feeSatoshis
  if (outputSatoshis < 546) {
    throw new Error(
      `Total (${totalInputSatoshis} sats) is too small to cover sweep fee (${feeSatoshis} sats)`
    )
  }

  const tx = new Transaction()
  const inputLockingScripts = cleanUtxos.map((utxo) => new P2PKH().lock(utxo.address))
  for (const utxo of cleanUtxos) {
    tx.addInput({
      sourceTXID: utxo.txid.trim().toLowerCase(),
      sourceOutputIndex: utxo.vout,
      sequence: 0xffffffff,
      unlockingScript: new UnlockingScript(),
    })
  }
  tx.addOutput({
    lockingScript: receiveLockingScript,
    satoshis: outputSatoshis,
  })

  onStatus?.(
    `Signing ${cleanUtxos.length} creator reward input${cleanUtxos.length === 1 ? '' : 's'}…`
  )
  for (let inputIndex = 0; inputIndex < cleanUtxos.length; inputIndex += 1) {
    const utxo = cleanUtxos[inputIndex]
    const keyInfo = keyMap.get(utxo.address)!
    const input = tx.inputs[inputIndex]

    const preimage = TransactionSignature.format({
      sourceTXID: utxo.txid.trim().toLowerCase(),
      sourceOutputIndex: utxo.vout,
      sourceSatoshis: utxo.satoshis,
      transactionVersion: tx.version,
      otherInputs: tx.inputs.filter((_, idx) => idx !== inputIndex),
      outputs: tx.outputs,
      inputIndex,
      subscript: inputLockingScripts[inputIndex],
      inputSequence: input.sequence ?? 0xffffffff,
      scope: SIGHASH_TYPE,
      lockTime: tx.lockTime,
    })
    const sighash = Hash.hash256(preimage)
    const pubKey = PublicKey.fromString(keyInfo.publicKeyHex)

    const { signature } = await wallet.createSignature({
      protocolID: keyInfo.protocolID,
      keyID: keyInfo.keyID,
      counterparty: 'self',
      hashToDirectlySign: sighash,
    })

    const parsedSignature = Signature.fromDER(signature)
    if (!ECDSA.verify(new BigNumber(sighash), parsedSignature, pubKey)) {
      throw new Error(
        `Wallet signature did not match derived creator key (${keyInfo.keyID})`
      )
    }

    input.unlockingScript = new UnlockingScript()
      .writeBin([...signature, SIGHASH_TYPE])
      .writeBin(pubKey.toDER() as number[])
  }

  const rawtx = tx.toHex()
  const knownTxids = Array.from(
    new Set(cleanUtxos.map((u) => u.txid.trim().toLowerCase()))
  )

  onStatus?.('Broadcasting creator reward sweep…')
  const broadcastRes = await fetch('/api/beef-cache', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rawtx,
      knownTxids,
      broadcastArc: true,
      includeBeef: true,
    }),
  })
  const broadcastBody = (await broadcastRes.json().catch(() => ({}))) as {
    txid?: string
    beef?: string
    error?: string
  }
  if (!broadcastRes.ok || !broadcastBody.txid) {
    throw new Error(
      broadcastBody.error || `Broadcast failed (${broadcastRes.status})`
    )
  }

  const txid = broadcastBody.txid.trim().toLowerCase()
  const pendingRecord: PendingDirectSweepRecord = {
    txid,
    derivationPrefix,
    derivationSuffix,
    senderIdentityKey: identityKey,
    satoshis: outputSatoshis,
    createdAt: Date.now(),
  }
  // Persist BRC-29 remittance BEFORE internalizing so a closed/failed prompt never strands funds.
  savePendingDirectSweep(pendingRecord)

  onStatus?.('Crediting main BRC-100 wallet…')

  let internalized = false
  let internalizeError: string | undefined
  try {
    await retryDirectSweepInternalize(
      pendingRecord,
      broadcastBody.beef,
      'Withdraw VZN creator rewards to wallet'
    )
    internalized = true
  } catch (err) {
    internalizeError = err instanceof Error ? err.message : String(err)
    console.warn('[brc100] creator reward sweep internalize failed:', err)
  }

  return {
    txid,
    inputCount: cleanUtxos.length,
    outputSatoshis,
    feeSatoshis,
    internalized,
    internalizeError,
  }
}
