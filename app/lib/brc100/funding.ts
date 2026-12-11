'use client'

import {
  BigNumber,
  ECDSA,
  Hash,
  LockingScript,
  P2PKH,
  PublicKey,
  Script,
  Signature,
  Transaction,
  TransactionSignature,
  UnlockingScript,
  Utils,
  type ActionStatus,
  type WalletAction,
} from '@bsv/sdk'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import { listBrc100BasketOutputs, parseOutpoint } from '@/app/lib/brc100/baskets'
import {
  BRC100_FUNDING_BASKET,
  BRC100_FUNDING_KEY_ID,
  BRC100_FUNDING_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'

/** Standard upper bound for a P2PKH unlock (DER sig + pubkey). */
const P2PKH_UNLOCKING_SCRIPT_LENGTH = 108

export type Brc100FundingIdentity = {
  publicKeyHex: string
  address: string
  pkhHex: string
}

const SIGHASH_TYPE =
  TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID

let cachedIdentity: Brc100FundingIdentity | null = null

/**
 * Address the app funds mints from. The private key stays in the BRC-100
 * wallet; only signatures cross the boundary.
 */
export async function getBrc100FundingIdentity(): Promise<Brc100FundingIdentity> {
  if (cachedIdentity) return cachedIdentity

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const { publicKey } = await wallet.getPublicKey({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    forSelf: true,
  })

  const pub = PublicKey.fromString(publicKey)
  const address = pub.toAddress()

  cachedIdentity = {
    publicKeyHex: publicKey,
    address,
    pkhHex: Utils.toHex(Hash.hash160(pub.toDER() as number[])),
  }
  return cachedIdentity
}

export function clearBrc100FundingIdentity(): void {
  cachedIdentity = null
}

/**
 * Move satoshis from the wallet's own change pool to the app funding address.
 * The wallet may split its change however it likes — this is a plain payment,
 * not the mint. Creates `count` equal-sized P2PKH outputs for parallel mints.
 */
export async function topUpBrc100Funding(
  satoshisPerOutput: number,
  count = 1
): Promise<{
  txid: string
  address: string
}> {
  if (!Number.isInteger(satoshisPerOutput) || satoshisPerOutput <= 0) {
    throw new Error('Top-up amount must be a positive whole number of satoshis')
  }
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('Top-up count must be a positive integer')
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const identity = await getBrc100FundingIdentity()
  const lockingScript = new P2PKH().lock(identity.address).toHex()

  const customInstructions = JSON.stringify({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    type: 'P2PKH',
  })

  const result = await wallet.createAction({
    description: 'Fund VZN mint balance',
    outputs: Array.from({ length: count }, (_, index) => ({
      lockingScript,
      satoshis: satoshisPerOutput,
      basket: BRC100_FUNDING_BASKET,
      customInstructions,
      outputDescription: `VZN mint funding ${index + 1}/${count}`,
    })),
    options: {
      acceptDelayedBroadcast: false,
    },
  })

  if (!result.txid) {
    throw new Error('Wallet did not return a txid for the funding top-up')
  }

  return { txid: result.txid, address: identity.address }
}

function outpointKey(txid: string | undefined, vout: number | undefined): string | null {
  if (!txid || typeof vout !== 'number' || !Number.isInteger(vout) || vout < 0) return null
  return `${txid}.${vout}`
}

/**
 * Spend every tracked `vzn mint funding` UTXO and credit the main BRC-100
 * wallet via BRC-29 `wallet payment` using direct Bitails / WhatsOnChain
 * broadcast.
 *
 * Avoids BSV Desktop's `createAction` + `signAction` sweep draft, which can
 * lock up basket UTXOs locally when BSV Desktop's internal broadcaster fails
 * or crashes during rollback (`Storage method abortAction failed`).
 */
export async function sweepBrc100FundingToDefault(): Promise<{
  txid: string
  satoshis: number
  outputCount: number
}> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const listing = await listBrc100BasketOutputs(BRC100_FUNDING_BASKET)
  const spendable = listing.spendableOutputs.filter(
    (output) => (output.satoshis ?? 0) > 0
  )
  if (spendable.length === 0) {
    throw new Error('No mint funding outputs to sweep back to the wallet')
  }

  const parsedInputs = spendable
    .map((output) => {
      const parsed = parseOutpoint(output.outpoint)
      if (!parsed) return null
      return {
        txid: parsed.txid,
        vout: parsed.vout,
        satoshis: output.satoshis ?? 0,
        outpoint: output.outpoint,
      }
    })
    .filter(
      (
        item
      ): item is { txid: string; vout: number; satoshis: number; outpoint: string } =>
        Boolean(item && item.satoshis > 0)
    )

  if (parsedInputs.length === 0) {
    throw new Error('No valid mint funding outpoints to sweep back to the wallet')
  }

  const result = await directSweepWocUtxosToMainWallet(parsedInputs)

  // Only drop spent outputs from the funding basket AFTER the tx is on-chain.
  const CHUNK_SIZE = 10
  for (let i = 0; i < parsedInputs.length; i += CHUNK_SIZE) {
    const chunk = parsedInputs.slice(i, i + CHUNK_SIZE)
    await Promise.allSettled(
      chunk.map((item) =>
        wallet.relinquishOutput({
          basket: BRC100_FUNDING_BASKET,
          output: item.outpoint.includes(':')
            ? item.outpoint.replace(':', '.')
            : item.outpoint,
        })
      )
    )
  }

  return {
    txid: result.txid,
    satoshis: result.outputSatoshis,
    outputCount: parsedInputs.length,
  }
}

const SWEEP_REFS_STORAGE_KEY = 'vzn_brc100_sweep_refs'

export type StoredSweepReference = {
  reference: string
  txid?: string
  satoshis?: number
  createdAt: number
}

export function getStoredSweepReferences(): StoredSweepReference[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(SWEEP_REFS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is StoredSweepReference =>
        Boolean(item && typeof item.reference === 'string' && item.reference.trim())
    )
  } catch {
    return []
  }
}

function saveStoredSweepReferences(entries: StoredSweepReference[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      SWEEP_REFS_STORAGE_KEY,
      JSON.stringify(entries.slice(0, 50))
    )
  } catch {
    // ignore storage quota errors
  }
}

function rememberSweepReference(entry: {
  reference: string
  txid?: string
  satoshis?: number
}): void {
  const existing = getStoredSweepReferences().filter(
    (item) => item.reference !== entry.reference
  )
  existing.unshift({
    reference: entry.reference,
    txid: entry.txid,
    satoshis: entry.satoshis,
    createdAt: Date.now(),
  })
  saveStoredSweepReferences(existing)
}

export function forgetSweepReference(reference: string): void {
  const remaining = getStoredSweepReferences().filter(
    (item) => item.reference !== reference
  )
  saveStoredSweepReferences(remaining)
}

function hexToBase64(hex: string): string {
  const clean = hex.trim()
  const bytes = new Uint8Array(clean.length / 2)
  for (let i = 0; i < clean.length; i += 2) {
    bytes[i / 2] = parseInt(clean.slice(i, i + 2), 16)
  }
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

/**
 * Extract an abortable action reference from BRC-153 synthetic labels
 * (`reference <hex>`), an inline `reference` property, or localStorage.
 */
function resolveActionReference(
  action: WalletAction,
  storedByTxid: Map<string, string>
): string | null {
  const inlineRef = (action as WalletAction & { reference?: unknown }).reference
  if (typeof inlineRef === 'string' && inlineRef.trim()) {
    return inlineRef.trim()
  }

  for (const label of action.labels ?? []) {
    const match = /^reference\s+(.+)$/i.exec(label.trim())
    if (!match) continue
    const raw = match[1].trim()
    if (/^[0-9a-f]+$/i.test(raw) && raw.length % 2 === 0) {
      try {
        return hexToBase64(raw)
      } catch {
        return raw
      }
    }
    return raw
  }

  if (action.txid) {
    const stored = storedByTxid.get(action.txid.trim().toLowerCase())
    if (stored) return stored
  }

  return null
}

/**
 * Attempt to reconstruct the exact signed transaction hex from a `WalletAction`.
 * Returns null unless the reconstructed txid cryptographically matches `action.txid`.
 */
export function reconstructActionRawTx(action: WalletAction): string | null {
  if (!action.txid || !action.inputs?.length || !action.outputs?.length) {
    return null
  }
  if (action.inputs.some((input) => !input.unlockingScript)) {
    return null
  }
  if (action.outputs.some((output) => !output.lockingScript)) {
    return null
  }

  try {
    const tx = new Transaction(
      action.version || 1,
      [],
      [],
      action.lockTime || 0
    )

    for (const input of action.inputs) {
      const parsed = parseOutpoint(input.sourceOutpoint)
      if (!parsed || !input.unlockingScript) return null
      tx.addInput({
        sourceTXID: parsed.txid,
        sourceOutputIndex: parsed.vout,
        unlockingScript: Script.fromHex(input.unlockingScript),
        sequence: input.sequenceNumber ?? 0xffffffff,
      })
    }

    const sortedOutputs = [...action.outputs].sort(
      (a, b) => a.outputIndex - b.outputIndex
    )
    for (const output of sortedOutputs) {
      if (!output.lockingScript) return null
      tx.addOutput({
        satoshis: output.satoshis,
        lockingScript: Script.fromHex(output.lockingScript),
      })
    }

    if (tx.id('hex').toLowerCase() !== action.txid.trim().toLowerCase()) {
      return null
    }
    return tx.toHex()
  } catch {
    return null
  }
}

export type SweepActionRecord = {
  txid: string
  status: ActionStatus
  satoshis: number
  description: string
  labels: string[]
  inputCount: number
  outputCount: number
  reference: string | null
  reconstructedRawTx: string | null
  knownInputTxids: string[]
  isPendingOrFailed: boolean
}

const PENDING_OR_FAILED_STATUSES = new Set<ActionStatus>([
  'sending',
  'failed',
  'unsigned',
  'unprocessed',
  'nosend',
  'nonfinal',
  'unproven',
])

/**
 * List all `vzn` sweep actions tracked by the BRC-100 wallet so pending/failed
 * sweeps can be inspected, aborted, or pushed to ARC.
 */
export async function listBrc100SweepActions(): Promise<SweepActionRecord[]> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const listed = await wallet.listActions({
    labels: ['vzn', 'sweep'],
    labelQueryMode: 'all',
    includeLabels: true,
    includeInputs: true,
    includeInputUnlockingScripts: true,
    includeOutputs: true,
    includeOutputLockingScripts: true,
    limit: 50,
    seekPermission: true,
  })

  const stored = getStoredSweepReferences()
  const storedByTxid = new Map<string, string>()
  for (const item of stored) {
    if (item.txid) {
      storedByTxid.set(item.txid.trim().toLowerCase(), item.reference)
    }
  }

  const records: SweepActionRecord[] = (listed.actions ?? []).map((action) => {
    const reference = resolveActionReference(action, storedByTxid)
    const reconstructedRawTx = reconstructActionRawTx(action)
    const knownInputTxids = Array.from(
      new Set(
        (action.inputs ?? [])
          .map((input) => parseOutpoint(input.sourceOutpoint)?.txid.toLowerCase())
          .filter((txid): txid is string => Boolean(txid))
      )
    )
    return {
      txid: action.txid,
      status: action.status,
      satoshis: action.satoshis,
      description: action.description,
      labels: action.labels ?? [],
      inputCount: action.inputs?.length ?? 0,
      outputCount: action.outputs?.length ?? 0,
      reference,
      reconstructedRawTx,
      knownInputTxids,
      isPendingOrFailed: PENDING_OR_FAILED_STATUSES.has(action.status),
    }
  })

  // Surface pending/failed actions first.
  return records.sort((a, b) => {
    if (a.isPendingOrFailed !== b.isPendingOrFailed) {
      return a.isPendingOrFailed ? -1 : 1
    }
    return 0
  })
}

export async function abortBrc100Action(
  reference: string
): Promise<{ aborted: boolean }> {
  const trimmed = reference.trim()
  if (!trimmed) {
    throw new Error('Action reference is required to abort')
  }
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const result = await wallet.abortAction({ reference: trimmed })
  if (result.aborted) {
    forgetSweepReference(trimmed)
  }
  return result
}

async function createBrc100FundingSignature(
  sighash: number[]
): Promise<{ derBytes: number[]; pubKey: PublicKey }> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const identity = await getBrc100FundingIdentity()
  const pubKey = PublicKey.fromString(identity.publicKeyHex)

  const { signature } = await wallet.createSignature({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    hashToDirectlySign: sighash,
  })

  const parsedSignature = Signature.fromDER(signature)
  // Catch a derivation mismatch here rather than as an obscure broadcast rejection.
  if (!ECDSA.verify(new BigNumber(sighash), parsedSignature, pubKey)) {
    throw new Error(
      'Wallet signature does not match the derived mint-funding key'
    )
  }

  return { derBytes: signature, pubKey }
}

export type FundingInputPrevout = {
  lockingScript: LockingScript
  satoshis: number
}

/**
 * Sign P2PKH funding inputs with the wallet-held key.
 */
export async function signBrc100FundingInputs(
  tx: Transaction,
  inputIndexes: number[],
  inputPrevouts?: Map<number, FundingInputPrevout>
): Promise<void> {
  if (inputIndexes.length === 0) return

  for (const inputIndex of inputIndexes) {
    const input = tx.inputs[inputIndex]
    const prevFromSource = input?.sourceTransaction?.outputs?.[input.sourceOutputIndex]
    const prev = inputPrevouts?.get(inputIndex) ?? (
      prevFromSource
        ? {
          lockingScript: prevFromSource.lockingScript,
          satoshis: Number(prevFromSource.satoshis ?? 0),
        }
        : undefined
    )
    if (!input || !prev) {
      throw new Error(`Funding input ${inputIndex} is missing its previous output`)
    }
    const sourceTXID = input.sourceTXID ?? input.sourceTransaction?.id('hex')
    if (!sourceTXID) {
      throw new Error(`Funding input ${inputIndex} is missing its source txid`)
    }

    const preimage = TransactionSignature.format({
      sourceTXID,
      sourceOutputIndex: input.sourceOutputIndex,
      sourceSatoshis: prev.satoshis,
      transactionVersion: tx.version,
      otherInputs: tx.inputs.filter((_, idx) => idx !== inputIndex),
      outputs: tx.outputs,
      inputIndex,
      subscript: prev.lockingScript,
      inputSequence: input.sequence ?? 0xffffffff,
      scope: SIGHASH_TYPE,
      lockTime: tx.lockTime,
    })
    const sighash = Hash.hash256(preimage)
    const { derBytes, pubKey } = await createBrc100FundingSignature(sighash)

    input.unlockingScript = new UnlockingScript()
      .writeBin([...derBytes, SIGHASH_TYPE])
      .writeBin(pubKey.toDER() as number[])
  }
}

/**
 * Build a lockup unlocking script (sig + pubkey + preimage) using the same
 * mint-funding key that locked the CLTV output at mint time.
 */
export async function signBrc100LockUnlockScript(args: {
  txHex: string
  inputIndex: number
  lockScriptHex: string
  satoshis: number
}): Promise<string> {
  const tx = Transaction.fromHex(args.txHex)
  const input = tx.inputs[args.inputIndex]
  if (!input?.sourceTXID) {
    throw new Error(`Lock unlock input ${args.inputIndex} is missing its source txid`)
  }
  const scriptCode = LockingScript.fromHex(args.lockScriptHex)
  const preimage = TransactionSignature.format({
    sourceTXID: input.sourceTXID,
    sourceOutputIndex: input.sourceOutputIndex,
    sourceSatoshis: args.satoshis,
    transactionVersion: tx.version,
    otherInputs: tx.inputs.filter((_, idx) => idx !== args.inputIndex),
    outputs: tx.outputs,
    inputIndex: args.inputIndex,
    subscript: scriptCode,
    inputSequence: input.sequence ?? 0xffffffff,
    scope: SIGHASH_TYPE,
    lockTime: tx.lockTime,
  })
  const sighash = Hash.hash256(preimage)
  const { derBytes, pubKey } = await createBrc100FundingSignature(sighash)

  return new UnlockingScript()
    .writeBin([...derBytes, SIGHASH_TYPE])
    .writeBin(pubKey.toDER() as number[])
    .writeBin(preimage)
    .toHex()
}

const BRC29_PROTOCOL_ID: [2, string] = [2, '3241645161d8']
const PENDING_DIRECT_SWEEPS_KEY = 'vzn_brc100_pending_direct_sweeps'

export type DirectSweepUtxoInput = {
  txid: string
  vout: number
  satoshis: number
}

export type PendingDirectSweepRecord = {
  txid: string
  derivationPrefix: string
  derivationSuffix: string
  senderIdentityKey: string
  satoshis: number
  createdAt: number
}

export type DirectSweepResult = {
  txid: string
  inputCount: number
  outputSatoshis: number
  feeSatoshis: number
  internalized: boolean
  internalizeError?: string
}

function randomBase64Nonce(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function hexToByteArray(hex: string): number[] {
  const clean = hex.trim().replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid BEEF hex returned by server')
  }
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16))
  }
  return bytes
}

function toAtomicBeefBytes(beefHex: string): number[] {
  const clean = beefHex.trim().replace(/^0x/i, '')
  if (clean.toLowerCase().startsWith('01010101')) {
    return hexToByteArray(clean)
  }
  return Array.from(Transaction.fromHexBEEF(clean).toAtomicBEEF())
}

export function getPendingDirectSweepInternalizations(): PendingDirectSweepRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(PENDING_DIRECT_SWEEPS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is PendingDirectSweepRecord =>
        Boolean(
          item &&
          typeof item.txid === 'string' &&
          typeof item.derivationPrefix === 'string' &&
          typeof item.derivationSuffix === 'string' &&
          typeof item.senderIdentityKey === 'string'
        )
    )
  } catch {
    return []
  }
}

export function savePendingDirectSweep(record: PendingDirectSweepRecord): void {
  if (typeof window === 'undefined') return
  try {
    const existing = getPendingDirectSweepInternalizations().filter(
      (item) => item.txid !== record.txid
    )
    existing.unshift(record)
    window.localStorage.setItem(
      PENDING_DIRECT_SWEEPS_KEY,
      JSON.stringify(existing.slice(0, 20))
    )
  } catch {
    // ignore storage errors
  }
}

function clearPendingDirectSweep(txid: string): void {
  if (typeof window === 'undefined') return
  try {
    const remaining = getPendingDirectSweepInternalizations().filter(
      (item) => item.txid.toLowerCase() !== txid.toLowerCase()
    )
    window.localStorage.setItem(
      PENDING_DIRECT_SWEEPS_KEY,
      JSON.stringify(remaining)
    )
  } catch {
    // ignore storage errors
  }
}

export type Brc29MainWalletDestination = {
  receiveAddress: string
  derivationPrefix: string
  derivationSuffix: string
  senderIdentityKey: string
}

/**
 * Derive a fresh BRC-29 self-payment address targeting the main BRC-100 wallet
 * (`protocol: 'wallet payment'`). Verifies self/counterparty key symmetry
 * before returning so funds are never sent to an unclaimable address.
 */
export async function deriveBrc29MainWalletDestination(): Promise<Brc29MainWalletDestination> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const { publicKey: identityKey } = await wallet.getPublicKey({
    identityKey: true,
  })
  if (!identityKey) {
    throw new Error('Could not read BRC-100 wallet identity public key')
  }

  const derivationPrefix = randomBase64Nonce(16)
  const derivationSuffix = randomBase64Nonce(16)
  const keyID = `${derivationPrefix} ${derivationSuffix}`

  const [{ publicKey: pubForSelf }, { publicKey: pubForCounterparty }] =
    await Promise.all([
      wallet.getPublicKey({
        protocolID: BRC29_PROTOCOL_ID,
        keyID,
        counterparty: identityKey,
        forSelf: true,
      }),
      wallet.getPublicKey({
        protocolID: BRC29_PROTOCOL_ID,
        keyID,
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

  return {
    receiveAddress,
    derivationPrefix,
    derivationSuffix,
    senderIdentityKey: identityKey,
  }
}

/**
 * Re-run `internalizeAction({ protocol: 'wallet payment' })` for a Direct Sweep
 * transaction that was already broadcast on-chain.
 */
export async function retryDirectSweepInternalize(
  record: PendingDirectSweepRecord,
  beefHexOverride?: string,
  description = 'Direct sweep VZN funding to wallet',
  options?: {
    labels?: string[]
    outputIndex?: number
  }
): Promise<void> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  let beefHex = beefHexOverride
  if (!beefHex) {
    const getRes = await fetch(
      `/api/beef-cache?txid=${encodeURIComponent(record.txid)}`
    )
    const data = (await getRes.json().catch(() => ({}))) as {
      beef?: string
      error?: string
    }
    if (!getRes.ok || typeof data.beef !== 'string') {
      throw new Error(
        data.error || `Could not fetch BEEF for ${record.txid.slice(0, 10)}…`
      )
    }
    beefHex = data.beef
  }

  const atomicBeef = toAtomicBeefBytes(beefHex)
  await wallet.internalizeAction({
    description,
    tx: atomicBeef,
    labels: options?.labels ?? ['vzn', 'sweep', 'reconcile'],
    outputs: [
      {
        outputIndex: options?.outputIndex ?? 0,
        protocol: 'wallet payment',
        paymentRemittance: {
          derivationPrefix: record.derivationPrefix,
          derivationSuffix: record.derivationSuffix,
          senderIdentityKey: record.senderIdentityKey,
        },
      },
    ],
    seekPermission: true,
  })

  clearPendingDirectSweep(record.txid)
}

/**
 * Bypass any stuck BSV Desktop `sending` sweep draft by building a fresh P2PKH
 * transaction directly from unspent on-chain UTXOs at the derived funding
 * address, signing with the derived funding key, broadcasting via Bitails/WOC,
 * and crediting the main BRC-100 wallet via BRC-29 `wallet payment`.
 */
export async function directSweepWocUtxosToMainWallet(
  utxos: DirectSweepUtxoInput[],
  onStatus?: (status: string) => void
): Promise<DirectSweepResult> {
  const cleanUtxos = utxos.filter(
    (u) =>
      /^[0-9a-f]{64}$/i.test(u.txid.trim()) &&
      Number.isInteger(u.vout) &&
      u.vout >= 0 &&
      Number.isFinite(u.satoshis) &&
      u.satoshis > 0
  )
  if (cleanUtxos.length === 0) {
    throw new Error('No valid unspent on-chain UTXOs to sweep')
  }

  onStatus?.('Deriving BRC-29 main wallet key…')
  const [destination, fundingIdentity] = await Promise.all([
    deriveBrc29MainWalletDestination(),
    getBrc100FundingIdentity(),
  ])
  const {
    receiveAddress,
    derivationPrefix,
    derivationSuffix,
    senderIdentityKey: identityKey,
  } = destination

  const receiveLockingScript = new P2PKH().lock(receiveAddress)
  const fundingLockingScript = new P2PKH().lock(fundingIdentity.address)

  const totalInputSatoshis = cleanUtxos.reduce((sum, u) => sum + u.satoshis, 0)
  // Conservative 100 sats/KB fee (well above 1 sat/KB relay fee).
  const estimatedBytes = 10 + cleanUtxos.length * 149 + 34
  const feeSatoshis = Math.max(100, Math.ceil((estimatedBytes / 1000) * 100))
  const outputSatoshis = totalInputSatoshis - feeSatoshis
  if (outputSatoshis < 546) {
    throw new Error(
      `Total (${totalInputSatoshis} sats) is too small to cover sweep fee (${feeSatoshis} sats)`
    )
  }

  const tx = new Transaction()
  const inputPrevouts = new Map<number, FundingInputPrevout>()
  for (let i = 0; i < cleanUtxos.length; i += 1) {
    const utxo = cleanUtxos[i]
    tx.addInput({
      sourceTXID: utxo.txid.trim().toLowerCase(),
      sourceOutputIndex: utxo.vout,
      sequence: 0xffffffff,
      unlockingScript: new UnlockingScript(),
    })
    inputPrevouts.set(i, {
      lockingScript: fundingLockingScript,
      satoshis: utxo.satoshis,
    })
  }
  tx.addOutput({
    lockingScript: receiveLockingScript,
    satoshis: outputSatoshis,
  })

  onStatus?.(`Signing ${cleanUtxos.length} input${cleanUtxos.length === 1 ? '' : 's'}…`)
  const inputIndexes = cleanUtxos.map((_, index) => index)
  await signBrc100FundingInputs(tx, inputIndexes, inputPrevouts)

  const rawtx = tx.toHex()
  const knownTxids = Array.from(
    new Set(cleanUtxos.map((u) => u.txid.trim().toLowerCase()))
  )

  onStatus?.('Broadcasting via Bitails / WhatsOnChain…')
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
  // Persist derivation remittance BEFORE internalizing so a closed prompt never strands funds.
  savePendingDirectSweep(pendingRecord)
  console.log('[brc100] direct sweep broadcast accepted', {
    txid,
    inputCount: cleanUtxos.length,
    outputSatoshis,
    feeSatoshis,
  })

  onStatus?.('Crediting main BRC-100 wallet…')
  let internalized = false
  let internalizeError: string | undefined
  try {
    await retryDirectSweepInternalize(pendingRecord, broadcastBody.beef)
    internalized = true
  } catch (err) {
    internalizeError = err instanceof Error ? err.message : String(err)
    console.warn('[brc100] direct sweep wallet payment internalize failed:', err)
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
