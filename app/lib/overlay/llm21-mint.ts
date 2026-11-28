import { Transaction, Utils } from '@bsv/sdk'
import { bsv } from 'scrypt-ts'

import { decodeBrc162 } from '@/app/lib/brc162'
import { normalizeOverlayBaseUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const MAP_PREFIX = '1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5'
const LOCK_SCRIPT_PARAM_PREFIX =
  '2097dfd76851bf465e8f715593b217714858bbe9570ff3bd5e33840a34e20ff0262102ba79df5f8ae7604a9830f03c7933028186aede0675a16f025dc4f8be8eec0382201008ce7480da41702918d1ec8e6849ba32b4d65b1e40dc669c31a1e6306b266c000014'
const ORDINAL_MARKER = '0063036f726451'

export type OverlayLookupOutput = {
  beef?: number[]
  outputIndex?: number
  context?: unknown
}

export type Llm21MintSummary = {
  txid: string
  postTxid: string
  appName: string | null
  lockSatoshis: number
  unlockHeight: number
  lockOutpoint: string
  lockOutputIndex: number
  lockPkh: string | null
  rewardPkh: string | null
  blockHeight: number
  /** Minter UTXO spent by this mint (usually input 0). */
  contractInputTxid: string | null
  contractInputVout: number | null
}

export type EnrichedOverlayOutput = OverlayLookupOutput & {
  mint?: {
    txid: string
    outputIndex?: number
    outpoint?: string
    lockSatoshis?: number
    blockHeight?: number
    inputCount?: number
    outputCount?: number
    likeOutputIndex?: number
    postTxid?: string
    appName?: string
    contractInputTxid?: string
    contractInputVout?: number
    lockOutput: {
      index: number
      outpoint: string
      satoshis?: number
      pkh?: string
      unlockHeight?: number
    }
    likeOutput: {
      index: number
      postTxid?: string
      appName?: string
      protocol: string
      type?: string
    }
    rewardOutput: {
      index: number
      outpoint: string
      satoshis?: number
      token?: Record<string, string>
      pkh?: string
    }
  }
  decodeError?: string
}

type LookupPayload = {
  type?: string
  outputs?: OverlayLookupOutput[]
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function readPushData(
  bytes: Buffer,
  offset: number
): { data: Buffer; nextOffset: number } | null {
  const op = bytes[offset]
  if (op == null) return null

  if (op >= 0x01 && op <= 0x4b) {
    const start = offset + 1
    const end = start + op
    if (end > bytes.length) return null
    return { data: bytes.subarray(start, end), nextOffset: end }
  }

  if (op === 0x4c) {
    const len = bytes[offset + 1]
    if (len == null) return null
    const start = offset + 2
    const end = start + len
    if (end > bytes.length) return null
    return { data: bytes.subarray(start, end), nextOffset: end }
  }

  if (op === 0x4d) {
    const len = bytes.readUInt16LE(offset + 1)
    const start = offset + 3
    const end = start + len
    if (end > bytes.length) return null
    return { data: bytes.subarray(start, end), nextOffset: end }
  }

  return null
}

function readPushes(scriptHex: string): string[] {
  const bytes = Buffer.from(scriptHex, 'hex')
  if (bytes.length < 2 || bytes[0] !== 0x00 || bytes[1] !== 0x6a) return []

  const pushes: string[] = []
  let i = 2
  while (i < bytes.length) {
    const push = readPushData(bytes, i)
    if (!push) return []
    pushes.push(Utils.toUTF8([...push.data]))
    i = push.nextOffset
  }
  return pushes
}

function decodeMapLike(scriptHex: string): { appName: string; postTxid: string } | null {
  const fields = readPushes(scriptHex)
  if (fields.length < 8) return null
  const [prefix, set, appKey, appName, typeKey, type, txKey, postTxid] = fields
  if (
    prefix !== MAP_PREFIX ||
    set !== 'SET' ||
    appKey !== 'app' ||
    typeKey !== 'type' ||
    type !== 'like' ||
    txKey !== 'tx' ||
    !postTxid
  ) {
    return null
  }
  return { appName, postTxid }
}

function decodeOrdinalBsv20(scriptHex: string): Record<string, string> | null {
  const markerIndex = scriptHex.indexOf(ORDINAL_MARKER)
  if (markerIndex < 0 || markerIndex % 2 !== 0) return null

  const bytes = Buffer.from(scriptHex.slice(markerIndex), 'hex')
  if (bytes.length < 11 || bytes[0] !== 0x00 || bytes[1] !== 0x63) return null

  const ordPush = readPushData(bytes, 2)
  if (!ordPush || ordPush.data.toString('utf8') !== 'ord') return null
  if (bytes[ordPush.nextOffset] !== 0x51) return null

  const contentType = readPushData(bytes, ordPush.nextOffset + 1)
  if (!contentType || contentType.data.toString('utf8') !== 'application/bsv-20') {
    return null
  }
  if (bytes[contentType.nextOffset] !== 0x00) return null

  const content = readPushData(bytes, contentType.nextOffset + 1)
  if (!content) return null

  try {
    const parsed = JSON.parse(content.data.toString('utf8')) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).flatMap(([key, value]) => {
        return typeof value === 'string' || typeof value === 'number'
          ? [[key, String(value)]]
          : []
      })
    )
  } catch {
    return null
  }
}

/** BRC-162 reward in the same field shape the JSON transfer inscription decodes to. */
function decodeBrc162Transfer(scriptHex: string): Record<string, string> | null {
  const decoded = decodeBrc162(scriptHex)
  if (!decoded?.tokenId) return null
  return { p: 'bsv-20', op: 'transfer', id: decoded.tokenId, amt: decoded.amt }
}

function decodeLockOutput(scriptHex: string): { pkh?: string; unlockHeight?: number } {
  const pkhStart = scriptHex.indexOf(LOCK_SCRIPT_PARAM_PREFIX)
  const direct =
    pkhStart >= 0
      ? {
          pkh: scriptHex.slice(
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length,
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length + 40
          ),
          lockHeightPush: scriptHex.slice(
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length + 40,
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length + 42
          ),
          lockHeightHex: scriptHex.slice(
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length + 42,
            pkhStart + LOCK_SCRIPT_PARAM_PREFIX.length + 48
          ),
        }
      : null
  const fuzzy = scriptHex.match(/14([0-9a-f]{40})03([0-9a-f]{6})61/i)
  const pkh = direct?.pkh ?? fuzzy?.[1]
  const lockHeightPush = direct?.lockHeightPush ?? (fuzzy ? '03' : undefined)
  const lockHeightHex = direct?.lockHeightHex ?? fuzzy?.[2]

  if (!pkh || !lockHeightHex || !/^[0-9a-f]{40}$/i.test(pkh) || lockHeightPush !== '03') {
    return {}
  }

  return {
    pkh: pkh.toLowerCase(),
    unlockHeight: Buffer.from(lockHeightHex, 'hex').readUIntLE(0, 3),
  }
}

function decodeMintFromTx(
  tx: Transaction,
  preferredLockIndex?: number
): NonNullable<EnrichedOverlayOutput['mint']> | null {
  const likeOutputIndex = tx.outputs.findIndex((txOutput) => {
    return decodeMapLike(txOutput.lockingScript.toHex()) !== null
  })
  if (likeOutputIndex < 0) return null

  const like = decodeMapLike(tx.outputs[likeOutputIndex].lockingScript.toHex())
  if (!like) return null

  let lockOutputIndex =
    typeof preferredLockIndex === 'number' ? preferredLockIndex : likeOutputIndex - 1
  if (
    lockOutputIndex < 0 ||
    !decodeLockOutput(tx.outputs[lockOutputIndex]?.lockingScript.toHex() || '').unlockHeight
  ) {
    // Parallel mint can put multiple successor outs before the lockup.
    lockOutputIndex = -1
    for (let i = 0; i < tx.outputs.length; i += 1) {
      if (decodeLockOutput(tx.outputs[i].lockingScript.toHex()).unlockHeight) {
        lockOutputIndex = i
        break
      }
    }
  }
  if (lockOutputIndex < 0) return null

  const rewardOutputIndex = likeOutputIndex + 1
  const lockOutput = tx.outputs[lockOutputIndex]
  const rewardOutput = tx.outputs[rewardOutputIndex]
  const lockScript = lockOutput?.lockingScript.toHex()
  const rewardScript = rewardOutput?.lockingScript.toHex()
  const decodedLock = lockScript ? decodeLockOutput(lockScript) : {}
  const decodedReward = rewardScript
    ? decodeOrdinalBsv20(rewardScript) ?? decodeBrc162Transfer(rewardScript)
    : null

  const minterInput = tx.inputs[0]
  const contractInputTxid =
    typeof minterInput?.sourceTXID === 'string' &&
    /^[0-9a-f]{64}$/i.test(minterInput.sourceTXID)
      ? minterInput.sourceTXID.toLowerCase()
      : undefined
  const contractInputVout =
    typeof minterInput?.sourceOutputIndex === 'number' &&
    Number.isInteger(minterInput.sourceOutputIndex) &&
    minterInput.sourceOutputIndex >= 0
      ? minterInput.sourceOutputIndex
      : undefined

  const txid = tx.id('hex')
  return {
    txid,
    outputIndex: lockOutputIndex,
    outpoint: `${txid}.${lockOutputIndex}`,
    lockSatoshis: lockOutput?.satoshis ?? undefined,
    blockHeight: tx.lockTime,
    inputCount: tx.inputs.length,
    outputCount: tx.outputs.length,
    likeOutputIndex,
    postTxid: like.postTxid,
    appName: like.appName,
    contractInputTxid,
    contractInputVout,
    lockOutput: {
      index: lockOutputIndex,
      outpoint: `${txid}.${lockOutputIndex}`,
      satoshis: lockOutput?.satoshis ?? undefined,
      pkh: decodedLock.pkh,
      unlockHeight: decodedLock.unlockHeight,
    },
    likeOutput: {
      index: likeOutputIndex,
      postTxid: like.postTxid,
      appName: like.appName,
      protocol: MAP_PREFIX,
      type: 'like',
    },
    rewardOutput: {
      index: rewardOutputIndex,
      outpoint: `${txid}.${rewardOutputIndex}`,
      satoshis: rewardOutput?.satoshis ?? undefined,
      token: decodedReward ?? undefined,
      pkh: rewardScript?.match(/76a914([0-9a-f]{40})88ac$/i)?.[1]?.toLowerCase(),
    },
  }
}

/** Decode a lookup output's BEEF into mint/like/lock fields. */
export function enrichLlm21LookupOutput(
  output: OverlayLookupOutput
): EnrichedOverlayOutput {
  if (!Array.isArray(output.beef)) {
    return output
  }

  try {
    const tx = Transaction.fromBEEF(output.beef)
    const mint = decodeMintFromTx(
      tx,
      typeof output.outputIndex === 'number' ? output.outputIndex : undefined
    )
    if (!mint) {
      return { ...output, decodeError: 'Not a LockLikeMint (no MAP like / lockup)' }
    }
    return { ...output, mint }
  } catch (error) {
    return {
      ...output,
      decodeError: errorMessage(error),
    }
  }
}

/** Decode an already-parsed mint tx (e.g. the subject of an overlay BEEF). */
export function enrichLlm21MintFromTx(tx: Transaction): EnrichedOverlayOutput {
  const mint = decodeMintFromTx(tx)
  if (!mint) {
    return { decodeError: 'Not a LockLikeMint (no MAP like / lockup)' }
  }
  return { outputIndex: mint.lockOutput.index, mint }
}

/** Decode a raw mint tx hex (1sat-stack history path — no /lookup BEEF). */
export function enrichLlm21MintFromRawTx(rawtx: string): EnrichedOverlayOutput {
  try {
    return enrichLlm21MintFromTx(Transaction.fromHex(rawtx.trim()))
  } catch (error) {
    return { decodeError: errorMessage(error) }
  }
}

/** Narrow enriched lookup mint into fields the likes backfill needs. */
export function toLlm21MintSummary(
  enriched: EnrichedOverlayOutput
): Llm21MintSummary | null {
  const mint = enriched.mint
  if (!mint?.txid || !mint.postTxid) return null

  const unlockHeight = mint.lockOutput.unlockHeight
  const lockSatoshis = mint.lockOutput.satoshis ?? mint.lockSatoshis
  const lockOutputIndex = mint.lockOutput.index
  if (
    typeof unlockHeight !== 'number' ||
    !Number.isFinite(unlockHeight) ||
    unlockHeight <= 0 ||
    typeof lockSatoshis !== 'number' ||
    !Number.isFinite(lockSatoshis) ||
    lockSatoshis <= 0 ||
    !Number.isInteger(lockOutputIndex) ||
    lockOutputIndex < 0
  ) {
    return null
  }

  const blockHeight =
    typeof mint.blockHeight === 'number' && Number.isFinite(mint.blockHeight)
      ? Math.floor(mint.blockHeight)
      : 0

  return {
    txid: mint.txid.toLowerCase(),
    postTxid: mint.postTxid.trim().toLowerCase(),
    appName: mint.appName?.trim() || null,
    lockSatoshis: Math.floor(lockSatoshis),
    unlockHeight: Math.floor(unlockHeight),
    lockOutpoint: mint.lockOutput.outpoint,
    lockOutputIndex,
    lockPkh: mint.lockOutput.pkh ?? null,
    rewardPkh: mint.rewardOutput.pkh ?? null,
    blockHeight,
    contractInputTxid: mint.contractInputTxid ?? null,
    contractInputVout:
      typeof mint.contractInputVout === 'number' ? mint.contractInputVout : null,
  }
}

export function pkhHexToAddress(pkhHex: string): string | null {
  const clean = pkhHex.trim().toLowerCase()
  if (!/^[0-9a-f]{40}$/.test(clean)) return null
  try {
    return bsv.Address.fromPublicKeyHash(
      Buffer.from(clean, 'hex'),
      bsv.Networks.mainnet
    ).toString()
  } catch {
    return null
  }
}

export type Llm21LookupQuery = {
  postTxid?: string
  txid?: string
  limit?: number
  skip?: number
  sortOrder?: 'asc' | 'desc'
}

export async function fetchLlm21LookupPage(
  query: Llm21LookupQuery
): Promise<{ status: number; outputs: EnrichedOverlayOutput[]; raw: unknown }> {
  const overlayUrl = process.env.OVERLAY_URL ?? 'http://localhost:8080'
  const service = process.env.OVERLAY_LOOKUP_SERVICE ?? 'ls_llm21_vzn'

  const upstream = await fetch(`${normalizeOverlayBaseUrl(overlayUrl)}/lookup`, {
    method: 'POST',
    headers: overlayUpstreamHeaders(overlayUrl, {
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify({
      service,
      query: {
        postTxid: query.postTxid,
        txid: query.txid,
        limit: query.limit ?? 25,
        skip: query.skip ?? 0,
        sortOrder: query.sortOrder ?? 'desc',
      },
    }),
    cache: 'no-store',
  })

  const text = await upstream.text()
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    payload = { raw: text }
  }

  if (
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as LookupPayload).outputs)
  ) {
    const outputs = ((payload as LookupPayload).outputs ?? []).map(
      enrichLlm21LookupOutput
    )
    return { status: upstream.status, outputs, raw: payload }
  }

  return { status: upstream.status, outputs: [], raw: payload }
}

const WOC_TX_HEX = 'https://api.whatsonchain.com/v1/bsv/main/tx'

async function fetchRawTxHex(txid: string): Promise<string | null> {
  try {
    const response = await fetch(`${WOC_TX_HEX}/${txid}/hex`, { cache: 'no-store' })
    if (!response.ok) return null
    const hex = (await response.text()).trim()
    return /^[0-9a-fA-F]+$/.test(hex) && hex.length > 20 ? hex : null
  } catch {
    return null
  }
}

/**
 * Prefer go-overlay `/lookup` (BEEF). On 404 / missing service, fall back to the
 * same minter-tree history path the tree page uses (mint spend txids only).
 */
export async function discoverLlm21MintOutputs(options: {
  limit?: number
  maxPages?: number
}): Promise<{
  source: 'lookup' | 'tree'
  outputs: EnrichedOverlayOutput[]
  scanned: number
}> {
  const pageLimit = options.limit ?? 50
  const maxPages = options.maxPages ?? 20

  const first = await fetchLlm21LookupPage({
    limit: pageLimit,
    skip: 0,
    sortOrder: 'desc',
  })

  if (first.status < 400 && (first.outputs.length > 0 || first.status === 200)) {
    const outputs = [...first.outputs]
    for (let page = 1; page < maxPages; page += 1) {
      const next = await fetchLlm21LookupPage({
        limit: pageLimit,
        skip: page * pageLimit,
        sortOrder: 'desc',
      })
      if (next.status >= 400 || next.outputs.length === 0) break
      outputs.push(...next.outputs)
      if (next.outputs.length < pageLimit) break
    }
    return { source: 'lookup', outputs, scanned: outputs.length }
  }

  // Typical 1sat-stack / bsv21-overlay host: no POST /lookup
  if (
    first.status === 404 ||
    first.status === 405 ||
    first.status === 501 ||
    first.status >= 400
  ) {
    const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
    if (!originId) {
      throw new Error(
        `Overlay /lookup unavailable (${first.status}). Set NEXT_PUBLIC_LLM21_ORIGIN_ID for tree fallback.`
      )
    }

    const { loadMinterTree, mintSpendTxidsFromTree } = await import(
      '@/app/lib/overlay/bsv21-minter-tree'
    )
    // Tree history must page fully (same as /api/overlay/minters/tree).
    // maxPages/limit only cap how many mint spends we decode for this run.
    const tree = await loadMinterTree(originId)
    const allMintTxids = mintSpendTxidsFromTree(tree)
    const decodeCap = Math.max(pageLimit * maxPages, pageLimit)
    const mintTxids = allMintTxids.slice(0, decodeCap)
    const outputs: EnrichedOverlayOutput[] = []
    for (const txid of mintTxids) {
      const hex = await fetchRawTxHex(txid)
      if (!hex) {
        outputs.push({ decodeError: `Missing rawtx for ${txid}` })
        continue
      }
      outputs.push(enrichLlm21MintFromRawTx(hex))
    }
    return { source: 'tree', outputs, scanned: mintTxids.length }
  }

  throw new Error(`LLM21 lookup failed with status ${first.status}`)
}
