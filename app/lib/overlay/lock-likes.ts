import { Transaction, Utils } from '@bsv/sdk'

import { unpublishedAuthors, type BapAuthor } from '@/app/lib/bap/identity'
import { resolveBsocialAuthorsByAddress } from '@/app/lib/overlay/bsocial-identity'
import { loadMinterTree, mintSpendTxidsFromTree } from '@/app/lib/overlay/bsv21-minter-tree'
import {
  enrichLlm21MintFromTx,
  pkhHexToAddress,
  toLlm21MintSummary,
} from '@/app/lib/overlay/llm21-mint'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const DECODE_CONCURRENCY = 8
const INDEXED_POST_BATCH_SIZE = 50
/** Feed pages / bursts share one snapshot per (origin, tip) briefly. */
const SNAPSHOT_TTL_MS = 5_000

/** Qualifies for the $VZN reward column on the leaderboard. */
const VZN_MIN_BLOCKS = 700
const VZN_MIN_SATS = 10_000_000
const VZN_PER_QUALIFYING_LOCK = 1000

export type OverlayLockLike = {
  txid: string
  post_txid: string
  app: string | null
  sats_amount: number
  block_height: number
  unlock_height: number
  blocks_locked: number
  /** Address the mint's $VZN reward pays: the locker's BAP root address. */
  locker_address: string
  /** Address that can unlock the sats (wallet payment key). */
  lock_address: string | null
  /** Overlay ingest timestamp in Unix ms (present once 1sat-stack records lock_likes.timestamp). */
  timestamp?: number | null
}

export type OverlayLockLikeWithLocker = OverlayLockLike & {
  liker_profile: BapAuthor | null
}

export type LockLeaderboardEntry = {
  locker_address: string
  bap_id: string | null
  username: string | null
  avatar_url: string | null
  totalLockedSats: number
  activeLocksCount: number
  mockVZN: number
}

type Snapshot = { at: number; likes: OverlayLockLike[] }

export type OverlayPostLockSummary = {
  totalSats: number
  count: number
}

const globalStore = globalThis as typeof globalThis & {
  __vznLockLikeDecodes?: Map<string, OverlayLockLike | null>
  __vznLockLikeSnapshots?: Map<string, Promise<Snapshot>>
}
const decodes = (globalStore.__vznLockLikeDecodes ??= new Map())
const snapshots = (globalStore.__vznLockLikeSnapshots ??= new Map())

/** Clear the short-lived per-instance snapshot immediately after a mint is admitted. */
export function invalidateLockLikesSnapshot(): void {
  snapshots.clear()
}

function originId(): string {
  const value = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!value) throw new Error('NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured')
  return value
}

/** `null` = the tx is a mint but not a lock-like; throws on fetch failure so it is retried. */
async function decodeMint(origin: string, txid: string): Promise<OverlayLockLike | null> {
  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bsv21/${origin}/tx/${txid}?beef=true`
  const response = await fetch(url, {
    headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`Overlay tx ${txid} lookup failed (${response.status})`)
  }
  const body = (await response.json()) as { beef?: string }
  if (!body.beef) throw new Error(`Overlay tx ${txid} has no BEEF`)

  const tx = Transaction.fromBEEF(Utils.toArray(body.beef, 'base64'))
  const summary = toLlm21MintSummary(enrichLlm21MintFromTx(tx))
  if (!summary) return null

  const lockAddress = summary.lockPkh ? pkhHexToAddress(summary.lockPkh) : null
  const lockerAddress = (summary.rewardPkh ? pkhHexToAddress(summary.rewardPkh) : null) ?? lockAddress
  if (!lockerAddress) return null

  return {
    txid: summary.txid,
    post_txid: summary.postTxid,
    app: summary.appName,
    sats_amount: summary.lockSatoshis,
    block_height: summary.blockHeight,
    unlock_height: summary.unlockHeight,
    blocks_locked: Math.max(summary.unlockHeight - summary.blockHeight, 0),
    locker_address: lockerAddress,
    lock_address: lockAddress,
  }
}

async function fetchIndexedLockLikesBatch(
  origin: string,
  options?: { postTxids?: string[]; tip?: number }
): Promise<OverlayLockLike[] | null> {
  const stackUrl = getOneSatStackUrl()
  const base = `${stackUrl}/1sat/bsv21/${encodeURIComponent(origin)}/lock-likes`
  const params = new URLSearchParams()
  if (options?.tip && options.tip > 0) {
    params.set('tip', String(Math.floor(options.tip)))
  }
  if (options?.postTxids && options.postTxids.length > 0) {
    params.set('post', options.postTxids.join(','))
  }
  const query = params.toString()
  const url = query ? `${base}?${query}` : base
  const response = await fetch(url, {
    headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    cache: 'no-store',
  })
  if (response.status === 404 || response.status === 405) return null
  if (!response.ok) {
    throw new Error(`Overlay lock-likes lookup failed (${response.status})`)
  }
  const rows = (await response.json()) as unknown
  if (!Array.isArray(rows)) return null
  return rows as OverlayLockLike[]
}

async function fetchIndexedLockLikes(
  origin: string,
  options?: { postTxids?: string[]; tip?: number }
): Promise<OverlayLockLike[] | null> {
  const postTxids = options?.postTxids
  if (!postTxids || postTxids.length <= INDEXED_POST_BATCH_SIZE) {
    return fetchIndexedLockLikesBatch(origin, options)
  }

  const batches: string[][] = []
  for (let i = 0; i < postTxids.length; i += INDEXED_POST_BATCH_SIZE) {
    batches.push(postTxids.slice(i, i + INDEXED_POST_BATCH_SIZE))
  }
  const results = await Promise.all(
    batches.map((batch) =>
      fetchIndexedLockLikesBatch(origin, { postTxids: batch, tip: options?.tip })
    )
  )
  if (results.some((rows) => rows === null)) return null
  return (results as OverlayLockLike[][]).flat()
}

async function buildSnapshot(origin: string, tip?: number): Promise<Snapshot> {
  try {
    const indexed = await fetchIndexedLockLikes(origin, { tip })
    if (indexed !== null) {
      return { at: Date.now(), likes: indexed }
    }
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'digest' in error &&
      typeof (error as { digest?: unknown }).digest === 'string' &&
      (error as { digest: string }).digest.includes('PRERENDER')
    ) {
      throw error
    }
    if (
      error &&
      typeof error === 'object' &&
      'digest' in error &&
      (error as { digest?: unknown }).digest === 'HANGING_PROMISE_REJECTION'
    ) {
      throw error
    }
    console.warn('[lock-likes] indexed endpoint failed, falling back to BEEF walk', error)
  }

  const tree = await loadMinterTree(origin)
  const txids = mintSpendTxidsFromTree(tree)
  const pending = txids.filter((txid) => !decodes.has(txid))

  for (let i = 0; i < pending.length; i += DECODE_CONCURRENCY) {
    await Promise.all(
      pending.slice(i, i + DECODE_CONCURRENCY).map(async (txid) => {
        try {
          decodes.set(txid, await decodeMint(origin, txid))
        } catch (error) {
          console.warn('[lock-likes] decode failed', txid, error)
        }
      })
    )
  }

  let likes = txids
    .map((txid) => decodes.get(txid))
    .filter((like): like is OverlayLockLike => Boolean(like))
  if (tip && tip > 0) {
    likes = likes.filter((like) => like.unlock_height > tip)
  }
  return { at: Date.now(), likes }
}

/**
 * Lock-like mints from the bsv21 overlay. Pass `tip` whenever only active locks are needed
 * so 1sat-stack filters `unlock_height > tip` in SQLite before returning rows.
 */
export async function loadOverlayLockLikes(options?: {
  refresh?: boolean
  tip?: number
}): Promise<OverlayLockLike[]> {
  const origin = originId()
  const tip = options?.tip && options.tip > 0 ? Math.floor(options.tip) : 0
  const cacheKey = `${origin}:${tip}`

  if (!options?.refresh) {
    const current = snapshots.get(cacheKey)
    if (current) {
      const snapshot = await current.catch(() => null)
      if (snapshot && Date.now() - snapshot.at < SNAPSHOT_TTL_MS) return snapshot.likes
    }
  }
  const promise = buildSnapshot(origin, tip > 0 ? tip : undefined)
  snapshots.set(cacheKey, promise)
  // Keep map tiny when chain tip advances over long warm-Lambda lifetimes.
  if (snapshots.size > 8) {
    const oldestKey = snapshots.keys().next().value
    if (oldestKey && oldestKey !== cacheKey) snapshots.delete(oldestKey)
  }
  return (await promise).likes
}

/** Attach the locker's BAP identity by reward address, then lock address. */
export async function withLockers(likes: OverlayLockLike[]): Promise<OverlayLockLikeWithLocker[]> {
  const addresses = likes.flatMap((like) =>
    like.lock_address ? [like.locker_address, like.lock_address] : [like.locker_address]
  )
  const authors = await resolveBsocialAuthorsByAddress(addresses).catch((error) => {
    console.warn('[lock-likes] bsocial identity lookup failed', error)
    return new Map<string, BapAuthor>()
  })
  const missingRewardAddresses = [
    ...new Set(
      likes
        .filter(
          (like) =>
            !authors.get(like.locker_address) &&
            !(like.lock_address && authors.get(like.lock_address))
        )
        .map((like) => like.locker_address)
    ),
  ]
  // The reward pays the identity-0 address. Hashing that is the unpublished BAP id.
  const derived = await unpublishedAuthors(missingRewardAddresses).catch((error) => {
    console.warn('[lock-likes] unpublished BAP id derivation failed', error)
    return new Map<string, BapAuthor>()
  })
  return likes.map((like) => ({
    ...like,
    liker_profile:
      authors.get(like.locker_address) ??
      (like.lock_address ? authors.get(like.lock_address) : undefined) ??
      derived.get(like.locker_address) ??
      null,
  }))
}

/**
 * Fast batched lock summaries (`totalSats` + `count`) for a page of posts.
 * Queries 1sat-stack's indexed `?post=&tip=` endpoint directly with zero BAP profile lookups.
 */
export async function loadActiveLockSummariesForPosts(
  postTxids: string[],
  tipHeight: number,
  options?: { refresh?: boolean }
): Promise<Record<string, OverlayPostLockSummary>> {
  const wanted = [
    ...new Set(postTxids.map((txid) => txid.trim().toLowerCase()).filter(Boolean)),
  ]
  const summaries: Record<string, OverlayPostLockSummary> = {}
  for (const txid of wanted) {
    summaries[txid] = { totalSats: 0, count: 0 }
  }
  if (wanted.length === 0) return summaries

  const tip = tipHeight > 0 ? Math.floor(tipHeight) : 0
  let likes: OverlayLockLike[] | null = null
  try {
    likes = await fetchIndexedLockLikes(originId(), {
      postTxids: wanted,
      tip: tip > 0 ? tip : undefined,
    })
  } catch (error) {
    console.warn('[lock-likes] indexed post summary lookup failed, falling back', error)
    likes = null
  }

  if (likes === null) {
    const wantedSet = new Set(wanted)
    likes = (await loadOverlayLockLikes({ refresh: options?.refresh, tip })).filter((like) =>
      wantedSet.has(like.post_txid)
    )
  }

  for (const like of likes) {
    if (tip > 0 && like.unlock_height <= tip) continue
    const key = like.post_txid.toLowerCase()
    const entry = summaries[key]
    if (!entry) continue
    entry.totalSats += like.sats_amount
    entry.count += 1
  }
  return summaries
}

export async function loadLockLikesForPosts(
  postTxids: string[],
  options?: { refresh?: boolean; tip?: number }
): Promise<Record<string, OverlayLockLikeWithLocker[]>> {
  const wanted = new Set(postTxids.map((txid) => txid.trim().toLowerCase()).filter(Boolean))
  const tip = options?.tip && options.tip > 0 ? Math.floor(options.tip) : 0
  let likes: OverlayLockLike[] | null = null
  if (wanted.size > 0) {
    try {
      likes = await fetchIndexedLockLikes(originId(), {
        postTxids: [...wanted],
        tip: tip > 0 ? tip : undefined,
      })
    } catch {
      likes = null
    }
  }
  if (likes === null) {
    likes = (await loadOverlayLockLikes({ refresh: options?.refresh, tip })).filter((like) =>
      wanted.has(like.post_txid)
    )
  }
  if (tip > 0) {
    likes = likes.filter((like) => like.unlock_height > tip)
  }
  const grouped: Record<string, OverlayLockLikeWithLocker[]> = {}
  for (const txid of wanted) grouped[txid] = []
  for (const like of await withLockers(likes)) {
    const key = like.post_txid.toLowerCase()
    if (grouped[key]) grouped[key].push(like)
  }
  return grouped
}

/** Lockers ranked by sats still locked at `tipHeight` (a lock cannot be spent before it unlocks). */
export async function loadLockLeaderboard(tipHeight: number): Promise<{
  entries: LockLeaderboardEntry[]
  totalSatsLocked: number
}> {
  const active = (await loadOverlayLockLikes({ tip: tipHeight })).filter(
    (like) => like.unlock_height > tipHeight
  )
  const byLocker = new Map<string, LockLeaderboardEntry>()
  let totalSatsLocked = 0

  for (const like of await withLockers(active)) {
    totalSatsLocked += like.sats_amount
    const key = like.liker_profile?.bap_id ?? like.locker_address
    const entry =
      byLocker.get(key) ??
      ({
        locker_address: like.locker_address,
        bap_id: like.liker_profile?.bap_id ?? null,
        username: like.liker_profile?.username ?? null,
        avatar_url: like.liker_profile?.avatar_url ?? null,
        totalLockedSats: 0,
        activeLocksCount: 0,
        mockVZN: 0,
      } satisfies LockLeaderboardEntry)
    entry.totalLockedSats += like.sats_amount
    entry.activeLocksCount += 1
    if (like.blocks_locked >= VZN_MIN_BLOCKS && like.sats_amount >= VZN_MIN_SATS) {
      entry.mockVZN += VZN_PER_QUALIFYING_LOCK
    }
    byLocker.set(key, entry)
  }

  const entries = [...byLocker.values()].sort((a, b) => b.totalLockedSats - a.totalLockedSats)
  return { entries, totalSatsLocked }
}
