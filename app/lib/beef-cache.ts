import { Beef, MerklePath, Transaction } from '@bsv/sdk'

import { isBsv21MinterPoolOp } from '@/app/lib/bsv21-minter-pool'
import { debugLog } from '@/app/lib/debug-log'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'
import { fetchWhatsOnChain, wocFetchJson, wocFetchText } from '@/app/lib/woc-retry-fetch'

const WOC_BASE_URL = 'https://api.whatsonchain.com/v1/bsv/main'

type TscProof = {
  txOrId: string
  target: string
  index: number
  nodes: string[]
}

type BlockHeader = {
  height: number
  merkleroot: string
}

type LatestContractTipRawTx = {
  txid: string
  outputIndex: number
  rawtx: string
}

type OverlayBsv21Parent = {
  originId: string
  txid: string
}

type BuildCachedBeefOptions = {
  knownTxids?: string[]
  overlayBsv21Parent?: OverlayBsv21Parent
  overlayBsv21Parents?: OverlayBsv21Parent[]
  /** Base64 BEEF from overlay `?beef=true` when already fetched (e.g. client prefetch). Skips server overlay HTTP when valid. */
  overlayParentBeefBase64?: string
  fundingParents?: PreparedFundingParent[]
}

export type BuildCachedBeefTimings = {
  parseRawTxMs: number
  overlayParentBeefFetchMs?: number
  overlayParentBeefSource: 'client-body' | 'cache' | 'overlay' | 'none'
  overlayParentBeefSources?: Record<'client-body' | 'cache' | 'overlay' | 'none', number>
  overlayParentBeefRequestedCount?: number
  overlayParentBeefHitCount?: number
  overlayParentBeefMissCount?: number
  hydrateMs: number
  serializeBeefMs: number
  elapsedMs: number
  overlaySeededInputTxidCount: number
  hydratedInputTxidCount: number
  preparedFundingParentCount: number
}

type OverlayTransactionResponse = {
  beef?: string
}

type OverlayUnspentOutput = {
  txid?: string
  vout?: number
  outputIndex?: number
  outpoint?: string
  data?: {
    bsv21?: {
      address?: string
      amt?: string
      op?: string
      id?: string
    }
  }
}

export type PreparedFundingParent = {
  txid: string
  rawtx: string
  merklePathHex: string | null
}

function isValidTxid(txid: string): boolean {
  return /^[0-9a-f]{64}$/i.test(txid)
}

function overlayOutpoint(output: OverlayUnspentOutput): { txid: string; outputIndex: number } | null {
  if (output.txid && typeof output.vout === 'number') {
    return { txid: output.txid, outputIndex: output.vout }
  }

  if (output.txid && typeof output.outputIndex === 'number') {
    return { txid: output.txid, outputIndex: output.outputIndex }
  }

  if (output.outpoint) {
    const separator = output.outpoint.includes('_') ? '_' : '.'
    const [txid, outputIndexText] = output.outpoint.split(separator)
    const outputIndex = Number(outputIndexText)
    if (txid && Number.isInteger(outputIndex) && outputIndex >= 0) {
      return { txid, outputIndex }
    }
  }

  return null
}

function parseBsv21Amount(output: OverlayUnspentOutput): bigint {
  const amt = output.data?.bsv21?.amt
  return amt !== undefined && /^[0-9]+$/.test(amt) ? BigInt(amt) : BigInt(0)
}

function isOverlayMinterOutput(output: OverlayUnspentOutput, originId: string): boolean {
  const outpoint = overlayOutpoint(output)
  const bsv21 = output.data?.bsv21
  if (!bsv21) return false

  return (
    outpoint !== null &&
    (outpoint.outputIndex === 0 || outpoint.outputIndex === 1) &&
    isBsv21MinterPoolOp(bsv21.op) &&
    bsv21.id === originId &&
    typeof bsv21.amt === 'string' &&
    /^[0-9]+$/.test(bsv21.amt) &&
    !bsv21.address
  )
}

const HOT_RAWTX_CACHE_TTL_MS = 15_000
const HOT_RAWTX_CACHE_MAX_ENTRIES = 256
const hotRawTransactionCache = new Map<string, { rawtx: string; expiresAt: number }>()
const OVERLAY_PARENT_BEEF_CACHE_TTL_MS = 60_000
const OVERLAY_PARENT_BEEF_CACHE_MAX_ENTRIES = 64
const OVERLAY_PARENT_BEEF_FETCH_CONCURRENCY = 8
const overlayParentBeefCache = new Map<string, { beefBytes?: number[]; beefBase64?: string; expiresAt: number }>()

/**
 * A confirmed transaction's merkle path never changes, and neither does a block header
 * keyed by its own hash, so these are cached for the life of the process rather than on a TTL.
 * Bounded so a long-lived warm instance cannot grow without limit.
 */
const MERKLE_PATH_CACHE_MAX_ENTRIES = 2_000
const merklePathCache = new Map<string, { merklePathHex: string; confirmedHeight: number } | null>()
const blockHeaderCache = new Map<string, BlockHeader>()

/** Collapses concurrent requests for the same upstream resource into one in-flight fetch. */
const inFlightRawTransactions = new Map<string, Promise<string>>()
const inFlightMerklePaths = new Map<string, Promise<{ merklePathHex: string; confirmedHeight: number } | null>>()
const inFlightOverlayParentBeef = new Map<string, Promise<{
  beefBase64: string | null
  elapsedMs: number
  source: 'cache' | 'overlay' | 'none'
}>>()

function rememberBounded<K, V>(cache: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value
    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }
  cache.set(key, value)
}

/**
 * Runs `factory` unless an identical call is already in flight, in which case the existing
 * promise is shared. Prevents N concurrent mints from making N identical upstream calls.
 */
function dedupeInFlight<T>(
  registry: Map<string, Promise<T>>,
  key: string,
  factory: () => Promise<T>
): Promise<T> {
  const pending = registry.get(key)
  if (pending) {
    return pending
  }

  const promise = factory().finally(() => {
    registry.delete(key)
  })
  registry.set(key, promise)
  return promise
}

function buildBeefV2(tx: Transaction): Beef {
  const beef = new Beef()
  beef.mergeTransaction(tx)
  return beef
}

function transactionToHexAtomicBeefWithFullAncestors(tx: Transaction): string {
	const beef = buildBeefV2(tx)
  const tipTxid = tx.id('hex')
  return Buffer.from(beef.toBinaryAtomic(tipTxid)).toString('hex')
}

/**
 * Returns BEEF as raw bytes plus the tip txid. Callers on the broadcast path need both, and
 * deriving them here means a multi-MB BEEF never has to be hex-encoded and re-parsed just to
 * recover a txid that is already known.
 */
function transactionToAtomicBeefBytes(
  tx: Transaction,
  seedBeef?: Beef
): { bytes: number[]; txid: string } {
  const beef = seedBeef ?? buildBeefV2(tx)
  if (seedBeef) {
    beef.mergeTransaction(tx)
  }

  const tipTxid = tx.id('hex')
  const atomicTx = beef.findAtomicTransaction(tipTxid)
  if (!atomicTx) {
    throw new Error(`Unable to build atomic BEEF for ${tipTxid}`)
  }

  return { bytes: beef.toBinaryAtomic(tipTxid), txid: tipTxid }
}

export function beefBytesToHex(bytes: number[]): string {
  return Buffer.from(bytes).toString('hex')
}

export function dedupeOverlayParents(parents: OverlayBsv21Parent[]): OverlayBsv21Parent[] {
  const seen = new Set<string>()
  const deduped: OverlayBsv21Parent[] = []

  for (const parent of parents) {
    const originId = parent.originId.trim()
    const txid = parent.txid.trim().toLowerCase()
    if (!originId || !isValidTxid(txid)) {
      continue
    }

    const key = `${originId}:${txid}`
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    deduped.push({ originId, txid })
  }

  return deduped
}

function mergeOverlayParentBeef(seed: Beef, parentBeef: Beef, parent: OverlayBsv21Parent): boolean {
  if (!parentBeef.findTxid(parent.txid)) {
    console.warn('[beef-cache] overlay parent BEEF txid mismatch; ignoring seed', {
      originId: parent.originId,
      txid: parent.txid,
    })
    return false
  }

  const maybeMergeBeef = seed as unknown as { mergeBeef?: (beef: Beef) => void }
  if (typeof maybeMergeBeef.mergeBeef === 'function') {
    maybeMergeBeef.mergeBeef(parentBeef)
    return true
  }

  const parentTx = parentBeef.findTxid(parent.txid)
  if (!parentTx) {
    return false
  }
  seed.mergeTransaction(parentTx as unknown as Transaction)
  return true
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await mapper(items[index])
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker())
  await Promise.all(workers)
  return results
}

/** Overlay and other non-WOC JSON helpers (no WOC retry layer). */
async function fetchJson<T>(url: string, headers?: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    cache: 'no-store',
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
  })
  const body = await response.text()

  if (!response.ok) {
    throw new Error(`Request failed (${response.status}): ${body || response.statusText}`)
  }

  return JSON.parse(body) as T
}

function overlayParentBeefCacheKey(parent: OverlayBsv21Parent): string {
  return `${parent.originId}:${parent.txid}`
}

function readCachedOverlayParentBeefEntry(
  parent: OverlayBsv21Parent
): { beefBytes?: number[]; beefBase64?: string; expiresAt: number } | null {
  const entry = overlayParentBeefCache.get(overlayParentBeefCacheKey(parent))
  if (!entry) {
    return null
  }

  if (entry.expiresAt <= Date.now()) {
    overlayParentBeefCache.delete(overlayParentBeefCacheKey(parent))
    return null
  }

  return entry
}

function readCachedOverlayParentBeefBase64(parent: OverlayBsv21Parent): string | null {
  const entry = readCachedOverlayParentBeefEntry(parent)
  if (!entry) {
    return null
  }

  if (!entry.beefBase64 && entry.beefBytes) {
    entry.beefBase64 = Buffer.from(entry.beefBytes).toString('base64')
  }

  return entry.beefBase64 ?? null
}

function pruneExpiredOverlayParentBeefCache(now: number): void {
  for (const [key, entry] of overlayParentBeefCache) {
    if (entry.expiresAt <= now) {
      overlayParentBeefCache.delete(key)
    }
  }
}

function writeCachedOverlayParentBeefBase64(parent: OverlayBsv21Parent, beefBase64: string): void {
  const now = Date.now()
  pruneExpiredOverlayParentBeefCache(now)
  rememberBounded(
    overlayParentBeefCache,
    overlayParentBeefCacheKey(parent),
    {
      beefBase64,
      expiresAt: now + OVERLAY_PARENT_BEEF_CACHE_TTL_MS,
    },
    OVERLAY_PARENT_BEEF_CACHE_MAX_ENTRIES
  )
}

/**
 * Write-through seed the server overlay parent BEEF cache after a mint tx is admitted
 * by the overlay, so subsequent mints spending its successor branch outputs hit memory
 * directly without an upstream overlay round-trip or base64 decode.
 */
export function seedOverlayBsv21ParentBeefCache(
  parent: OverlayBsv21Parent,
  beefBytes: number[]
): void {
  const originId = parent.originId.trim()
  const txid = parent.txid.trim()
  if (!originId || !isValidTxid(txid) || beefBytes.length === 0) {
    return
  }

  const now = Date.now()
  pruneExpiredOverlayParentBeefCache(now)
  rememberBounded(
    overlayParentBeefCache,
    overlayParentBeefCacheKey({ originId, txid }),
    {
      beefBytes,
      expiresAt: now + OVERLAY_PARENT_BEEF_CACHE_TTL_MS,
    },
    OVERLAY_PARENT_BEEF_CACHE_MAX_ENTRIES
  )
}

export async function prefetchOverlayBsv21ParentBeefBase64(parent: OverlayBsv21Parent): Promise<{
  beefBase64: string | null
  elapsedMs: number
  source: 'cache' | 'overlay' | 'none'
}> {
  const startedAt = Date.now()
  if (!parent.originId.trim() || !isValidTxid(parent.txid)) {
    console.log('[beef-cache] overlay parent BEEF prefetch skipped', {
      reason: 'invalid_origin_or_txid',
      elapsedMs: Date.now() - startedAt,
      originId: parent.originId,
      txid: parent.txid,
    })
    return { beefBase64: null, elapsedMs: Date.now() - startedAt, source: 'none' }
  }

  const cached = readCachedOverlayParentBeefBase64(parent)
  if (cached) {
    const elapsedMs = Date.now() - startedAt
    debugLog('[beef-cache] overlay parent BEEF prefetch cache hit', {
      originId: parent.originId,
      txid: parent.txid,
      elapsedMs,
      beefBase64Chars: cached.length,
    })
    return { beefBase64: cached, elapsedMs, source: 'cache' }
  }

  // A minter BEEF can be multi-MB; concurrent mints on the same instance must not each fetch it.
  return dedupeInFlight(inFlightOverlayParentBeef, overlayParentBeefCacheKey(parent), async () => {
    try {
      const stackUrl = getOneSatStackUrl()
      const url = `${stackUrl}/1sat/bsv21/${encodeURIComponent(
        parent.originId
      )}/tx/${encodeURIComponent(parent.txid)}?beef=true`

      const response = await fetchJson<OverlayTransactionResponse>(
        url,
        overlayUpstreamHeaders(stackUrl)
      )
      const elapsedMs = Date.now() - startedAt
      if (!response.beef || typeof response.beef !== 'string') {
        console.warn('[beef-cache] overlay parent BEEF prefetch unavailable (no beef in response)', {
          originId: parent.originId,
          txid: parent.txid,
          elapsedMs,
        })
        return { beefBase64: null, elapsedMs, source: 'none' as const }
      }

      const beefBase64 = response.beef.trim()
      writeCachedOverlayParentBeefBase64(parent, beefBase64)
      console.log('[beef-cache] overlay parent BEEF prefetched', {
        originId: parent.originId,
        txid: parent.txid,
        elapsedMs,
        beefBase64Chars: beefBase64.length,
      })
      return { beefBase64, elapsedMs, source: 'overlay' as const }
    } catch (error) {
      const elapsedMs = Date.now() - startedAt
      console.warn('[beef-cache] overlay parent BEEF prefetch threw', {
        originId: parent.originId,
        txid: parent.txid,
        elapsedMs,
        error: error instanceof Error ? error.message : String(error),
      })
      return { beefBase64: null, elapsedMs, source: 'none' as const }
    }
  })
}

async function fetchOverlayBsv21ParentBeef(parent: OverlayBsv21Parent): Promise<{
  beef: Beef | null
  elapsedMs: number
  source: 'cache' | 'overlay' | 'none'
}> {
  const startedAt = Date.now()
  if (!parent.originId.trim() || !isValidTxid(parent.txid)) {
    console.log('[beef-cache] overlay parent BEEF skipped', {
      reason: 'invalid_origin_or_txid',
      elapsedMs: Date.now() - startedAt,
      originId: parent.originId,
      txid: parent.txid,
    })
    return { beef: null, elapsedMs: Date.now() - startedAt, source: 'none' }
  }

  try {
    const cachedEntry = readCachedOverlayParentBeefEntry(parent)
    if (cachedEntry) {
      const bytes =
        cachedEntry.beefBytes ??
        (cachedEntry.beefBase64
          ? (cachedEntry.beefBytes = Array.from(Buffer.from(cachedEntry.beefBase64, 'base64')))
          : null)
      if (bytes && bytes.length > 0) {
        const beef = Beef.fromBinary(bytes)
        const elapsedMs = Date.now() - startedAt
        console.log('[beef-cache] overlay parent BEEF fetched', {
          originId: parent.originId,
          txid: parent.txid,
          elapsedMs,
          source: 'cache',
          beefBytes: bytes.length,
        })
        return { beef, elapsedMs, source: 'cache' }
      }
    }

    const result = await prefetchOverlayBsv21ParentBeefBase64(parent)
    if (!result.beefBase64) {
      return { beef: null, elapsedMs: Date.now() - startedAt, source: 'none' }
    }

    const bytes = Array.from(Buffer.from(result.beefBase64, 'base64'))
    const entry = readCachedOverlayParentBeefEntry(parent)
    if (entry && !entry.beefBytes) {
      entry.beefBytes = bytes
    }
    const beef = Beef.fromBinary(bytes)
    const elapsedMs = Date.now() - startedAt
    console.log('[beef-cache] overlay parent BEEF fetched', {
      originId: parent.originId,
      txid: parent.txid,
      elapsedMs,
      source: result.source,
      beefBase64Chars: result.beefBase64.length,
    })
    return { beef, elapsedMs, source: result.source }
  } catch (error) {
    const elapsedMs = Date.now() - startedAt
    console.warn('[beef-cache] overlay parent BEEF unavailable; falling back to hydration', {
      originId: parent.originId,
      txid: parent.txid,
      elapsedMs,
      error: error instanceof Error ? error.message : String(error),
    })
    return { beef: null, elapsedMs, source: 'none' }
  }
}

async function fetchOverlayMinterOutpointCandidates(
  originId: string,
  limit = 10
): Promise<Array<{ txid: string; outputIndex: number }>> {
  const stackUrl = getOneSatStackUrl()
  let response = await fetch(
    `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/minters?limit=256`,
    {
      method: 'GET',
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
      cache: 'no-store',
    }
  )
  if (response.status === 404 || response.status === 405) {
    response = await fetch(
      `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/unspent?limit=1000&rev=true`,
      {
        method: 'GET',
        headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
        cache: 'no-store',
      }
    )
  }
  const payload = (await response.json()) as unknown

  if (!response.ok) {
    throw new Error(`Overlay minter lookup failed (${response.status})`)
  }

  if (!Array.isArray(payload)) {
    throw new Error('Overlay minter lookup returned an unexpected response')
  }

  return payload
    .map((output) => output as OverlayUnspentOutput)
    .filter((output) => isOverlayMinterOutput(output, originId))
    .map((output) => {
      const outpoint = overlayOutpoint(output)
      return outpoint ? { ...outpoint, amount: parseBsv21Amount(output) } : null
    })
    .filter((candidate): candidate is { txid: string; outputIndex: number; amount: bigint } => {
      return candidate !== null
    })
    .sort((a, b) => {
      if (a.amount === b.amount) return 0
      return a.amount > b.amount ? -1 : 1
    })
    .slice(0, Math.max(1, limit))
    .map(({ txid, outputIndex }) => ({ txid, outputIndex }))
}

async function fetchLatestOverlayMinterOutpoint(originId: string): Promise<{ txid: string; outputIndex: number }> {
  const [latestMinter] = await fetchOverlayMinterOutpointCandidates(originId, 1)

  if (!latestMinter) {
    throw new Error('Overlay returned no live BSV21 minter outpoints')
  }

  return latestMinter
}

function convertTSCtoBUMP(tsc: TscProof, header: BlockHeader): MerklePath {
  const txid = tsc.txOrId
  const bump: {
    blockHeight: number
    path: Array<Array<{ offset: number; hash?: string; txid?: boolean; duplicate?: boolean }>>
  } = {
    blockHeight: header.height,
    path: [],
  }

  const leafOfInterest = { hash: txid, txid: true, offset: tsc.index }

  tsc.nodes.forEach((hash, idx) => {
    const offset = (tsc.index >> idx) ^ 1
    const leaf: { offset: number; hash?: string; duplicate?: boolean } = { offset }

    if (hash === '*') {
      leaf.duplicate = true
    } else {
      leaf.hash = hash
    }

    if (idx === 0) {
      bump.path.push(tsc.index % 2 ? [leafOfInterest, leaf] : [leaf, leafOfInterest])
      return
    }

    bump.path.push([leaf])
  })

  const merklePath = new MerklePath(bump.blockHeight, bump.path)
  if (header.merkleroot !== merklePath.computeRoot(txid)) {
    throw new Error('Invalid merkle path returned from WhatsOnChain')
  }

  return merklePath
}

async function fetchBlockHeaderCached(blockHash: string): Promise<BlockHeader> {
  const cached = blockHeaderCache.get(blockHash)
  if (cached) {
    return cached
  }

  const header = await wocFetchJson<BlockHeader>(`${WOC_BASE_URL}/block/${blockHash}/header`)
  rememberBounded(blockHeaderCache, blockHash, header, MERKLE_PATH_CACHE_MAX_ENTRIES)
  return header
}

async function fetchMerklePathFromStack(
  txid: string
): Promise<{ merklePathHex: string; confirmedHeight: number } | null> {
  const stackUrl = getOneSatStackUrl()
  try {
    const response = await fetch(
      `${stackUrl}/1sat/beef/${encodeURIComponent(txid)}/proof?format=hex`,
      {
        method: 'GET',
        headers: overlayUpstreamHeaders(stackUrl, { Accept: 'text/plain' }),
        cache: 'no-store',
      }
    )
    if (!response.ok) return null
    const hex = (await response.text()).trim()
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 16 || hex.length % 2 !== 0) {
      return null
    }
    const merklePath = MerklePath.fromHex(hex)
    if (!merklePath.blockHeight || merklePath.blockHeight <= 0) {
      return null
    }
    return {
      merklePathHex: merklePath.toHex(),
      confirmedHeight: merklePath.blockHeight,
    }
  } catch {
    return null
  }
}

async function fetchMerklePathHexUncached(
  txid: string
): Promise<{ merklePathHex: string; confirmedHeight: number } | null> {
  const fromStack = await fetchMerklePathFromStack(txid)
  if (fromStack) {
    return fromStack
  }

  const proofResponse = await fetchWhatsOnChain(`${WOC_BASE_URL}/tx/${txid}/proof/tsc`)
  if (!proofResponse.ok) {
    return null
  }

  const proofText = await proofResponse.text()
  if (!proofText.trim()) {
    return null
  }

  let parsedProof: TscProof | TscProof[]
  try {
    parsedProof = JSON.parse(proofText) as TscProof | TscProof[]
  } catch {
    return null
  }

  const tsc = Array.isArray(parsedProof) ? parsedProof[0] : parsedProof
  if (!tsc?.target) {
    return null
  }

  const header = await fetchBlockHeaderCached(tsc.target)
  const merklePath = convertTSCtoBUMP(tsc, header)

  return {
    merklePathHex: merklePath.toHex(),
    confirmedHeight: header.height,
  }
}

async function fetchMerklePathHex(txid: string): Promise<{ merklePathHex: string; confirmedHeight: number } | null> {
  if (merklePathCache.has(txid)) {
    return merklePathCache.get(txid) ?? null
  }

  return dedupeInFlight(inFlightMerklePaths, txid, async () => {
    const proof = await fetchMerklePathHexUncached(txid)
    // Only a confirmed proof is immutable. A miss means "not mined yet", which must be retried.
    if (proof) {
      rememberBounded(merklePathCache, txid, proof, MERKLE_PATH_CACHE_MAX_ENTRIES)
    }
    return proof
  })
}

async function fetchRawTransactionHex(txid: string): Promise<string> {
  const stackUrl = getOneSatStackUrl()
  try {
    const response = await fetch(
      `${stackUrl}/1sat/beef/${encodeURIComponent(txid)}/tx?format=hex`,
      {
        method: 'GET',
        headers: overlayUpstreamHeaders(stackUrl, { Accept: 'text/plain' }),
        cache: 'no-store',
      }
    )
    if (response.ok) {
      const hex = (await response.text()).trim()
      if (/^[0-9a-fA-F]+$/.test(hex) && hex.length > 20 && hex.length % 2 === 0) {
        return hex
      }
    }
  } catch {
    // fall through to WhatsOnChain / Bitails
  }

  try {
    return await wocFetchText(`${WOC_BASE_URL}/tx/${txid}/hex`)
  } catch {
    const response = await fetch(`https://api.bitails.io/tx/${txid}/raw`, { cache: 'no-store' })
    const body = await response.text()
    if (!response.ok) {
      throw new Error(`Request failed (${response.status}): ${body || response.statusText}`)
    }
    return body.trim()
  }
}

function readHotRawTransactionHex(txid: string): string | null {
  const entry = hotRawTransactionCache.get(txid)
  if (!entry) {
    return null
  }

  if (entry.expiresAt <= Date.now()) {
    hotRawTransactionCache.delete(txid)
    return null
  }

  return entry.rawtx
}

function writeHotRawTransactionHex(txid: string, rawtx: string): void {
  const now = Date.now()
  for (const [key, entry] of hotRawTransactionCache) {
    if (entry.expiresAt <= now) {
      hotRawTransactionCache.delete(key)
    }
  }
  rememberBounded(
    hotRawTransactionCache,
    txid,
    {
      rawtx,
      expiresAt: now + HOT_RAWTX_CACHE_TTL_MS,
    },
    HOT_RAWTX_CACHE_MAX_ENTRIES
  )
}

async function getRawTransactionHexCached(txid: string): Promise<string> {
  const hotRawtx = readHotRawTransactionHex(txid)
  if (hotRawtx) {
    return hotRawtx
  }

  return dedupeInFlight(inFlightRawTransactions, txid, async () => {
    const rawtx = await fetchRawTransactionHex(txid)
    writeHotRawTransactionHex(txid, rawtx)
    return rawtx
  })
}

export async function getRawTransactionHexForTxid(txid: string): Promise<string> {
  if (!isValidTxid(txid)) {
    throw new Error(`Invalid txid: ${txid}`)
  }

  return getRawTransactionHexCached(txid)
}

export async function getLatestContractTip(originId: string): Promise<{ txid: string; outputIndex: number }> {
  return fetchLatestOverlayMinterOutpoint(originId)
}

export async function getLatestContractTipCandidates(
  originId: string,
  limit = 10
): Promise<Array<{ txid: string; outputIndex: number }>> {
  return fetchOverlayMinterOutpointCandidates(originId, limit)
}

async function hydrateTransaction(
  txid: string,
  cache: Map<string, Transaction>,
  preparedParents: Map<string, PreparedFundingParent> = new Map(),
  inFlight: Map<string, Promise<Transaction>> = new Map()
): Promise<Transaction> {
  if (!isValidTxid(txid)) {
    throw new Error(`Invalid txid: ${txid}`)
  }

  const cachedTransaction = cache.get(txid)
  if (cachedTransaction) {
    return cachedTransaction
  }

  const pendingTransaction = inFlight.get(txid)
  if (pendingTransaction) {
    return pendingTransaction
  }

  const hydratePromise = hydrateTransactionUncached(txid, cache, preparedParents, inFlight)
  inFlight.set(txid, hydratePromise)
  try {
    return await hydratePromise
  } finally {
    inFlight.delete(txid)
  }
}

async function hydrateTransactionUncached(
  txid: string,
  cache: Map<string, Transaction>,
  preparedParents: Map<string, PreparedFundingParent>,
  inFlight: Map<string, Promise<Transaction>>
): Promise<Transaction> {
  const preparedParent = preparedParents.get(txid)
  const rawtx = preparedParent?.rawtx ?? await getRawTransactionHexCached(txid)

  if (!rawtx) {
    throw new Error(`Missing raw transaction for ${txid}`)
  }

  const tx = Transaction.fromHex(rawtx)
  cache.set(txid, tx)

  const merklePathHex = preparedParent?.merklePathHex ?? null
  if (merklePathHex) {
    tx.merklePath = MerklePath.fromHex(merklePathHex)
    return tx
  }

  const proof = preparedParent?.merklePathHex === null ? null : await fetchMerklePathHex(txid)
  if (proof) {
    tx.merklePath = MerklePath.fromHex(proof.merklePathHex)
    return tx
  }

  const sourceTxids = tx.inputs
    .map((input) => input.sourceTXID)
    .filter((id): id is string => !!id)
  if (sourceTxids.length !== tx.inputs.length) {
    throw new Error(`Missing sourceTXID while hydrating ${txid}`)
  }
  const hydrated = await Promise.all(
    sourceTxids.map((sourceTxid) => hydrateTransaction(sourceTxid, cache, preparedParents, inFlight))
  )
  tx.inputs.forEach((input, i) => {
    input.sourceTransaction = hydrated[i]
  })

  return tx
}

export async function getCachedBeefByTxid(txid: string): Promise<{ txid: string; beef: string }> {
  const tx = await hydrateTransaction(txid, new Map(), new Map(), new Map())
  return {
    txid,
    beef: transactionToHexAtomicBeefWithFullAncestors(tx),
  }
}

export async function getLatestContractTipBeef(originId: string): Promise<{
  txid: string
  outputIndex: number
  beef: string
}> {
  const { txid, outputIndex } = await getLatestContractTip(originId)
  const tx = await hydrateTransaction(txid, new Map(), new Map(), new Map())

  return {
    txid,
    outputIndex,
    beef: transactionToHexAtomicBeefWithFullAncestors(tx),
  }
}

export async function getLatestContractTipRawTx(originId: string): Promise<LatestContractTipRawTx> {
  const startedAt = Date.now()
  const { txid, outputIndex } = await getLatestContractTip(originId)
  const rawtx = await getRawTransactionHexCached(txid)

  console.log('[beef-cache] latest contract tip rawtx', {
    originId,
    txid,
    outputIndex,
    rawtxLength: rawtx.length,
    elapsedMs: Date.now() - startedAt,
  })

  return {
    txid,
    outputIndex,
    rawtx,
  }
}

export async function prepareFundingParents(txids: string[]): Promise<{
  parents: PreparedFundingParent[]
  skipped: Array<{ txid: string; reason: string }>
}> {
  const uniqueTxids = Array.from(new Set(txids.map((txid) => txid.trim()).filter(isValidTxid)))
  const results = await Promise.all(
    uniqueTxids.map(async (txid) => {
    try {
      // Independent upstream calls — the proof lookup does not need the rawtx.
      const [rawtx, proof] = await Promise.all([
        getRawTransactionHexCached(txid),
        fetchMerklePathHex(txid),
      ])
      return {
        ok: true as const,
        txid,
        rawtx,
        merklePathHex: proof?.merklePathHex ?? null,
      }
    } catch (error) {
      return {
        ok: false as const,
        txid,
        reason: error instanceof Error ? error.message : String(error),
      }
    }
    })
  )

  return {
    parents: results
      .filter((result): result is PreparedFundingParent & { ok: true } => result.ok)
      .map(({ txid, rawtx, merklePathHex }) => ({ txid, rawtx, merklePathHex })),
    skipped: results
      .filter((result): result is { ok: false; txid: string; reason: string } => !result.ok)
      .map(({ txid, reason }) => ({ txid, reason })),
  }
}

export async function buildCachedBeefFromRawTx(
  rawtx: string,
  options: BuildCachedBeefOptions | string[] = {}
): Promise<{ beefBytes: number[]; txid: string; timings: BuildCachedBeefTimings }> {
  const startedAt = Date.now()
  const parseRawTxStartedAt = Date.now()
  const tx = Transaction.fromHex(rawtx)
  const parseRawTxMs = Date.now() - parseRawTxStartedAt
  const cache = new Map<string, Transaction>()
  const normalizedOptions: BuildCachedBeefOptions = Array.isArray(options)
    ? { knownTxids: options }
    : options
  const knownTxids = normalizedOptions.knownTxids ?? []
  let overlayParentBeefFetchMs: number | undefined
  let overlayParentBeefSource: 'client-body' | 'cache' | 'overlay' | 'none' = 'none'
  const overlayParentBeefSources: Record<'client-body' | 'cache' | 'overlay' | 'none', number> = {
    'client-body': 0,
    cache: 0,
    overlay: 0,
    none: 0,
  }
  let overlayParentBeefHitCount = 0
  let seedBeef: Beef | null = null
  const overlayParents = dedupeOverlayParents([
    ...(normalizedOptions.overlayBsv21Parents ?? []),
    ...(normalizedOptions.overlayBsv21Parent ? [normalizedOptions.overlayBsv21Parent] : []),
  ])
  const overlayParent = overlayParents[0]
  const prefetchB64 = normalizedOptions.overlayParentBeefBase64?.trim()

  if (overlayParent && prefetchB64) {
    const overlayFetchStartedAt = Date.now()
    try {
      const clientBeef = Beef.fromBinary(Array.from(Buffer.from(prefetchB64, 'base64')))
      overlayParentBeefFetchMs = Date.now() - overlayFetchStartedAt
      const mergedSeed = new Beef()
      if (mergeOverlayParentBeef(mergedSeed, clientBeef, overlayParent)) {
        seedBeef = mergedSeed
        overlayParentBeefSource = 'client-body'
        overlayParentBeefSources['client-body'] += 1
        overlayParentBeefHitCount += 1
        console.log('[beef-cache] overlay parent BEEF from client prefetch', {
          elapsedMs: overlayParentBeefFetchMs,
          originId: overlayParent.originId,
          txid: overlayParent.txid,
        })
      } else {
        overlayParentBeefSource = 'none'
        overlayParentBeefSources.none += 1
      }
    } catch (error) {
      console.warn('[beef-cache] overlay parent BEEF prefetch base64 invalid; fetching server-side', {
        originId: overlayParent.originId,
        txid: overlayParent.txid,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const parentsToFetch = overlayParents.filter((parent) => {
    return !seedBeef?.findTxid(parent.txid)
  })
  if (parentsToFetch.length > 0) {
    const overlayFetchStartedAt = Date.now()
    const results = await mapWithConcurrency(
      parentsToFetch,
      OVERLAY_PARENT_BEEF_FETCH_CONCURRENCY,
      async (parent) => {
        const result = await fetchOverlayBsv21ParentBeef(parent)
        return { parent, ...result }
      }
    )
    overlayParentBeefFetchMs = (overlayParentBeefFetchMs ?? 0) + Date.now() - overlayFetchStartedAt

    for (const result of results) {
      overlayParentBeefSources[result.beef ? result.source : 'none'] += 1
      if (!result.beef) {
        continue
      }

      const nextSeed = seedBeef ?? new Beef()
      if (mergeOverlayParentBeef(nextSeed, result.beef, result.parent)) {
        seedBeef = nextSeed
        overlayParentBeefHitCount += 1
      }
    }

    if (overlayParentBeefHitCount > 0) {
      overlayParentBeefSource =
        overlayParentBeefSources.overlay > 0
          ? 'overlay'
          : overlayParentBeefSources.cache > 0
            ? 'cache'
            : 'client-body'
    }
  }
  const preparedParents = new Map(
    (normalizedOptions.fundingParents ?? [])
      .filter((parent) => isValidTxid(parent.txid) && parent.rawtx.trim())
      .map((parent) => [parent.txid, parent])
  )

  const sourceTxids = tx.inputs
    .map((input) => input.sourceTXID)
    .filter((id): id is string => !!id)
  if (sourceTxids.length !== tx.inputs.length) {
    throw new Error('A required source transaction is missing from the raw transaction inputs')
  }
  const uniqueSourceTxids = Array.from(new Set(sourceTxids))
	const ignoredKnownTxidCount = knownTxids.filter(
		(txid) => isValidTxid(txid) && uniqueSourceTxids.includes(txid)
	).length
  const overlaySeededInputTxidCount = seedBeef
    ? uniqueSourceTxids.filter((sourceTxid) => seedBeef.findTxid(sourceTxid)).length
    : 0
  const txidsToHydrate = seedBeef
    ? uniqueSourceTxids.filter((sourceTxid) => !seedBeef.findTxid(sourceTxid))
    : uniqueSourceTxids

  const hydrateStartedAt = Date.now()
  const inFlight = new Map<string, Promise<Transaction>>()
  const hydrated = await Promise.all(
    txidsToHydrate.map((sourceTxid) => hydrateTransaction(sourceTxid, cache, preparedParents, inFlight))
  )
  const hydrateMs = Date.now() - hydrateStartedAt
	const hydratedByTxid = new Map(txidsToHydrate.map((sourceTxid, index) => [sourceTxid, hydrated[index]]))
  tx.inputs.forEach((input, i) => {
    const sourceTxid = input.sourceTXID
		if (!sourceTxid) {
      return
    }
    const sourceTransaction = hydratedByTxid.get(sourceTxid)
    if (sourceTransaction) {
      input.sourceTransaction = sourceTransaction
    }
  })

  const serializeStartedAt = Date.now()
  const { bytes: beefBytes, txid } = transactionToAtomicBeefBytes(tx, seedBeef ?? undefined)
  const serializeBeefMs = Date.now() - serializeStartedAt
  const timings = {
    parseRawTxMs,
    overlayParentBeefFetchMs,
    overlayParentBeefSource,
    overlayParentBeefSources,
    overlayParentBeefRequestedCount: overlayParents.length,
    overlayParentBeefHitCount,
    overlayParentBeefMissCount: Math.max(overlayParents.length - overlayParentBeefHitCount, 0),
    hydrateMs,
    serializeBeefMs,
    elapsedMs: Date.now() - startedAt,
    overlaySeededInputTxidCount,
    hydratedInputTxidCount: txidsToHydrate.length,
    preparedFundingParentCount: preparedParents.size,
  }

  console.log('[beef-cache] built broadcast beef', {
    txid,
    inputCount: tx.inputs.length,
		ignoredKnownTxidCount,
    overlaySeedUsed: Boolean(seedBeef),
    beefByteLength: beefBytes.length,
    ...timings,
  })

  return {
    beefBytes,
    txid,
    timings,
  }
}

export async function persistBroadcastTransaction(params: {
  txid: string
  rawtx: string
  verified?: boolean
}): Promise<void> {
  const { txid, rawtx, verified } = params
  if (!verified) {
    const tx = Transaction.fromHex(rawtx)
    const computedTxid = tx.id('hex')

    if (computedTxid !== txid) {
      throw new Error(`TXID mismatch. Expected ${txid}, computed ${computedTxid}`)
    }
  }

  writeHotRawTransactionHex(txid, rawtx)
}