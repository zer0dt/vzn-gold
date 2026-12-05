import { buildCachedBeefFromRawTx } from '@/app/lib/beef-cache'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { setBoundedMapEntry } from '@/app/lib/overlay/single-flight-cache'
import { getBsocialStackUrl, normalizeOverlayBaseUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const BLOCK_HEADER_URL = process.env.BLOCK_HEADER_URL ?? 'https://junglebus.gorillapool.io'

/** Flattened post shape returned by the bsocial-overlay `/v1/social/posts` family. */
export type OverlayFeedPost = {
  txid: string
  content: string
  hasImage: boolean
  address: string
  app: string
  height: number
  /** Overlay ingest time (Unix ms). Stable for unconfirmed posts; prefer block time when height > 0. */
  timestamp?: number
  replyTo?: string
  replyCount: number
}

/** Convert overlay ingest timestamp to ISO. Accepts ms (normal) or seconds (legacy). */
export function overlayTimestampToIso(timestamp: number | null | undefined): string | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return null
  }
  const ms = timestamp < 1e12 ? timestamp * 1000 : timestamp
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

/**
 * Prefer the overlay timestamp once confirmed (overlay persists blk.t → timestamp ms on
 * merkle proof). Fall back to JungleBus header lookup, then ingest time for mempool posts.
 */
export function resolveOverlayCreatedAt(
  post: Pick<OverlayFeedPost, 'height' | 'timestamp'>,
  blockTimes: Map<number, string>,
  fallbackIso: string
): string {
  if (post.height > 0) {
    return (
      overlayTimestampToIso(post.timestamp) ??
      blockTimes.get(post.height) ??
      fallbackIso
    )
  }
  return overlayTimestampToIso(post.timestamp) ?? fallbackIso
}

type OverlayEnvelope<T> = {
  status: string
  message?: string
  result?: T
}

function overlayBase(): string {
  return getBsocialStackUrl()
}

async function overlayGet<T>(path: string): Promise<T> {
  const base = overlayBase()
  const response = await fetch(`${base}${path}`, {
    method: 'GET',
    cache: 'no-store',
    headers: overlayUpstreamHeaders(base, { accept: 'application/json' }),
  })

  const text = await response.text()
  let payload: OverlayEnvelope<T>
  try {
    payload = JSON.parse(text) as OverlayEnvelope<T>
  } catch {
    throw new Error(`bsocial overlay returned non-JSON (${response.status}): ${text.slice(0, 200)}`)
  }

  if (!response.ok || payload.status !== 'OK') {
    throw new Error(payload.message || `bsocial overlay request failed (${response.status})`)
  }

  return (payload.result ?? ([] as unknown as T))
}

/**
 * Submit a just-broadcast transaction as BEEF into 1sat-stack's BSocial overlay (`tm_bsocial`)
 * so it appears in `/1sat/bsocial/posts` before the next mined block.
 */
export async function ingestBsocialTransaction(rawTxHex: string): Promise<string> {
  const hex = rawTxHex.trim().replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error('ingestBsocialTransaction expects hex-encoded transaction bytes')
  }

  const { beefBytes, txid } = await buildCachedBeefFromRawTx(hex)
  const base = overlayBase()
  const response = await fetch(`${base}/1sat/bsocial/overlay/submit`, {
    method: 'POST',
    cache: 'no-store',
    headers: overlayUpstreamHeaders(base, {
      'content-type': 'application/octet-stream',
      'x-topics': 'tm_bsocial',
      accept: 'application/json',
    }),
    body: Buffer.from(beefBytes),
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(`bsocial overlay submit failed (${response.status}): ${text.slice(0, 200)}`)
  }

  return txid
}

export async function fetchRecentOverlayPosts(params: {
  limit: number
  offset: number
  /** Defaults to VZN.gold. Pass `null` to skip the app filter. */
  app?: string | null
  /** AIP signing addresses (BAP rotation). Overlay ignores this until rebuilt with the filter. */
  addresses?: string[]
}): Promise<OverlayFeedPost[]> {
  const search = new URLSearchParams({
    limit: String(params.limit),
    offset: String(params.offset),
  })
  const app = params.app === undefined ? DEFAULT_APP_NAME : params.app
  if (app) {
    search.set('app', app)
  }
  if (params.addresses?.length) {
    search.set('addresses', params.addresses.join(','))
  }

  return overlayGet<OverlayFeedPost[]>(`/1sat/bsocial/posts?${search.toString()}`)
}

const BY_TXIDS_BATCH_SIZE = 40

export async function fetchOverlayPostsByTxids(txids: string[]): Promise<OverlayFeedPost[]> {
  const unique = [...new Set(txids.filter(Boolean))]
  if (unique.length === 0) {
    return []
  }

  if (unique.length <= BY_TXIDS_BATCH_SIZE) {
    return overlayGet<OverlayFeedPost[]>(
      `/1sat/bsocial/posts/by-txids?tx=${encodeURIComponent(unique.join(','))}`
    )
  }

  const batches: string[][] = []
  for (let i = 0; i < unique.length; i += BY_TXIDS_BATCH_SIZE) {
    batches.push(unique.slice(i, i + BY_TXIDS_BATCH_SIZE))
  }
  const results = await Promise.all(
    batches.map((batch) =>
      overlayGet<OverlayFeedPost[]>(
        `/1sat/bsocial/posts/by-txids?tx=${encodeURIComponent(batch.join(','))}`
      )
    )
  )
  return results.flat()
}

export async function fetchOverlayReplies(params: {
  txid: string
  limit?: number
  offset?: number
}): Promise<OverlayFeedPost[]> {
  const search = new URLSearchParams({
    limit: String(params.limit ?? 100),
    offset: String(params.offset ?? 0),
  })

  return overlayGet<OverlayFeedPost[]>(
    `/1sat/bsocial/posts/${encodeURIComponent(params.txid)}/replies?${search.toString()}`
  )
}

/**
 * The overlay stores block height but no usable block wall-clock: `blk.t` is zero.
 * For confirmed posts, resolve height → JungleBus header time (needed for
 * `get_active_locks` cutoffs). For height-0 / mempool posts, use overlay `timestamp`
 * (ingest ms) instead — it is stable across refreshes, unlike falling back to "now".
 */
type ConfirmedTxInfo = {
  height: number
  blockTimeMs?: number
}

const UNCONFIRMED_RECHECK_MS = 15_000
const MAX_BLOCK_TIME_ENTRIES = 2_000
const MAX_CONFIRMED_TX_ENTRIES = 10_000
const MAX_UNCONFIRMED_CHECK_ENTRIES = 2_000
const globalBsocialCaches = globalThis as typeof globalThis & {
  __vznBlockTimeCache?: Map<number, string>
  __vznConfirmedTxCache?: Map<string, ConfirmedTxInfo>
  __vznUnconfirmedCheckedAt?: Map<string, number>
}
const blockTimeCache = (globalBsocialCaches.__vznBlockTimeCache ??= new Map<number, string>())
const confirmedTxCache = (globalBsocialCaches.__vznConfirmedTxCache ??= new Map<string, ConfirmedTxInfo>())
const unconfirmedCheckedAt = (globalBsocialCaches.__vznUnconfirmedCheckedAt ??= new Map<string, number>())

/** Permanent in-instance lookup for confirmed post heights (immutable once mined). */
export function getCachedConfirmedPostHeight(txid: string): number | undefined {
  return confirmedTxCache.get(txid)?.height
}

/** Remember confirmed post heights learned directly from overlay responses. */
export function rememberConfirmedPostHeight(txid: string, height: number, blockTimeMs?: number): void {
  if (!txid || !Number.isFinite(height) || height <= 0) return
  if (!confirmedTxCache.has(txid)) {
    setBoundedMapEntry(
      confirmedTxCache,
      txid,
      { height: Math.floor(height), blockTimeMs },
      MAX_CONFIRMED_TX_ENTRIES
    )
  }
}

/**
 * Fallback for posts that were admitted from mempool with `height: 0` and later mined
 * (until 1sat-stack's `bsocial` lookup service updates `blk.i` on confirmation).
 * Confirmed heights are cached permanently; unconfirmed checks are throttled to 15s.
 */
export async function resolveUnconfirmedPostHeights(
  posts: OverlayFeedPost[]
): Promise<OverlayFeedPost[]> {
  const now = Date.now()
  const toFetch: string[] = []

  const freshMempoolCutoffMs = now - 2 * 60 * 1000
  for (const post of posts) {
    if (post.height > 0 || !post.txid) continue
    if (confirmedTxCache.has(post.txid)) continue
    // Brand-new (<2 min) mempool posts don't need an external JungleBus probe on every windowed TOP fetch.
    if (typeof post.timestamp === 'number' && post.timestamp > freshMempoolCutoffMs) continue
    const lastChecked = unconfirmedCheckedAt.get(post.txid)
    if (lastChecked && now - lastChecked < UNCONFIRMED_RECHECK_MS) continue
    toFetch.push(post.txid)
  }

  const uniqueToFetch = [...new Set(toFetch)]
  if (uniqueToFetch.length > 0) {
    const baseUrl = normalizeOverlayBaseUrl(BLOCK_HEADER_URL)
    await Promise.all(
      uniqueToFetch.map(async (txid) => {
        try {
          const response = await fetch(
            `${baseUrl}/v1/transaction/get/${encodeURIComponent(txid)}`,
            {
              cache: 'no-store',
              signal: AbortSignal.timeout(3000),
            }
          )
          if (!response.ok) {
            setBoundedMapEntry(unconfirmedCheckedAt, txid, now, MAX_UNCONFIRMED_CHECK_ENTRIES)
            return
          }
          const data = (await response.json()) as {
            block_height?: number
            block_time?: number
          }
          if (typeof data.block_height === 'number' && data.block_height > 0) {
            setBoundedMapEntry(
              confirmedTxCache,
              txid,
              {
                height: data.block_height,
                blockTimeMs:
                  typeof data.block_time === 'number' && data.block_time > 0
                    ? data.block_time * 1000
                    : undefined,
              },
              MAX_CONFIRMED_TX_ENTRIES
            )
            unconfirmedCheckedAt.delete(txid)
          } else {
            setBoundedMapEntry(unconfirmedCheckedAt, txid, now, MAX_UNCONFIRMED_CHECK_ENTRIES)
          }
        } catch {
          setBoundedMapEntry(unconfirmedCheckedAt, txid, now, MAX_UNCONFIRMED_CHECK_ENTRIES)
        }
      })
    )
  }

  let changed = false
  const updated = posts.map((post) => {
    if (post.height > 0) return post
    const confirmed = confirmedTxCache.get(post.txid)
    if (!confirmed) return post
    changed = true
    return {
      ...post,
      height: confirmed.height,
      timestamp: confirmed.blockTimeMs ?? post.timestamp,
    }
  })

  return changed ? updated : posts
}

export async function resolveBlockTimes(heights: number[]): Promise<Map<number, string>> {
  const resolved = new Map<number, string>()
  const pending: number[] = []

  for (const height of new Set(heights)) {
    if (!height || height <= 0) continue
    const cached = blockTimeCache.get(height)
    if (cached) {
      resolved.set(height, cached)
    } else {
      pending.push(height)
    }
  }

  await Promise.all(
    pending.map(async (height) => {
      try {
        const response = await fetch(
          `${normalizeOverlayBaseUrl(BLOCK_HEADER_URL)}/v1/block_header/get/${height}`,
          { cache: 'no-store' }
        )
        if (!response.ok) return

        const header = (await response.json()) as { time?: number }
        if (typeof header.time !== 'number' || header.time <= 0) return

        const iso = new Date(header.time * 1000).toISOString()
        setBoundedMapEntry(blockTimeCache, height, iso, MAX_BLOCK_TIME_ENTRIES)
        resolved.set(height, iso)
      } catch {
        // Leave unresolved; callers fall back to the current time.
      }
    })
  )

  return resolved
}
