import { normalizeOverlayBaseUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const BSOCIAL_OVERLAY_URL = process.env.BSOCIAL_OVERLAY_URL ?? 'http://127.0.0.1:3001'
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
  return normalizeOverlayBaseUrl(BSOCIAL_OVERLAY_URL)
}

async function overlayGet<T>(path: string): Promise<T> {
  const response = await fetch(`${overlayBase()}${path}`, {
    method: 'GET',
    cache: 'no-store',
    headers: overlayUpstreamHeaders(BSOCIAL_OVERLAY_URL, { accept: 'application/json' }),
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
 * Push a just-broadcast raw transaction into the local bsocial overlay so it appears in
 * /v1/social/posts before the next block. Body is raw tx bytes (not hex).
 */
export async function ingestBsocialTransaction(rawTxHex: string): Promise<string> {
  const hex = rawTxHex.trim().replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error('ingestBsocialTransaction expects hex-encoded transaction bytes')
  }

  const bytes = Buffer.from(hex, 'hex')
  const response = await fetch(`${overlayBase()}/v1/ingest`, {
    method: 'POST',
    cache: 'no-store',
    headers: overlayUpstreamHeaders(BSOCIAL_OVERLAY_URL, {
      'content-type': 'application/octet-stream',
      accept: 'application/json',
    }),
    body: bytes,
  })

  const text = await response.text()
  let payload: OverlayEnvelope<{ txid?: string }>
  try {
    payload = JSON.parse(text) as OverlayEnvelope<{ txid?: string }>
  } catch {
    throw new Error(`bsocial ingest returned non-JSON (${response.status}): ${text.slice(0, 200)}`)
  }

  if (!response.ok || payload.status !== 'OK') {
    throw new Error(payload.message || `bsocial ingest failed (${response.status})`)
  }

  return payload.result?.txid || ''
}

export async function fetchRecentOverlayPosts(params: {
  limit: number
  offset: number
  app?: string
}): Promise<OverlayFeedPost[]> {
  const search = new URLSearchParams({
    limit: String(params.limit),
    offset: String(params.offset),
  })
  if (params.app) {
    search.set('app', params.app)
  }

  return overlayGet<OverlayFeedPost[]>(`/v1/social/posts?${search.toString()}`)
}

export async function fetchOverlayPostsByTxids(txids: string[]): Promise<OverlayFeedPost[]> {
  const unique = [...new Set(txids.filter(Boolean))]
  if (unique.length === 0) {
    return []
  }

  return overlayGet<OverlayFeedPost[]>(
    `/v1/social/posts/by-txids?tx=${encodeURIComponent(unique.join(','))}`
  )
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
    `/v1/social/posts/${encodeURIComponent(params.txid)}/replies?${search.toString()}`
  )
}

/**
 * The overlay stores block height but no usable block wall-clock: `blk.t` is zero.
 * For confirmed posts, resolve height → JungleBus header time (needed for
 * `get_active_locks` cutoffs). For height-0 / mempool posts, use overlay `timestamp`
 * (ingest ms) instead — it is stable across refreshes, unlike falling back to "now".
 */
const blockTimeCache = new Map<number, string>()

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
        blockTimeCache.set(height, iso)
        resolved.set(height, iso)
      } catch {
        // Leave unresolved; callers fall back to the current time.
      }
    })
  )

  return resolved
}
