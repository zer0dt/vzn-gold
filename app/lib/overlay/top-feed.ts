import { getCachedBlockHeight } from '@/app/lib/block-height'
import type { MainFeedTimePeriod } from '@/app/lib/query-keys'
import {
  fetchOverlayPostsByTxids,
  getCachedConfirmedPostHeight,
  rememberConfirmedPostHeight,
  resolveUnconfirmedPostHeights,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import {
  loadOverlayLockLikes,
  type OverlayLockLike,
  type OverlayPostLockSummary,
} from '@/app/lib/overlay/lock-likes'
import { SingleFlightCache } from '@/app/lib/overlay/single-flight-cache'
import {
  MAIN_FEED_PAGE_SIZE,
  timeWindowBlocks,
  type MainFeedPage,
} from '@/app/lib/posts'

const TOP_FEED_CACHE_TTL_MS = 120_000
const TOP_FEED_CACHE_MAX_ENTRIES = 128

const globalTopFeedCache = globalThis as typeof globalThis & {
  __vznTopFeedCache?: SingleFlightCache<MainFeedPage>
}

function getTopFeedCache(): SingleFlightCache<MainFeedPage> {
  return (globalTopFeedCache.__vznTopFeedCache ??= new SingleFlightCache<MainFeedPage>({
    maxEntries: TOP_FEED_CACHE_MAX_ENTRIES,
    ttlMs: TOP_FEED_CACHE_TTL_MS,
  }))
}

type RankedPost = {
  postTxid: string
  totalSats: number
  locks: OverlayLockLike[]
}

const WINDOW_SCAN_BATCH_SIZE = 32

async function loadOverlayTopFeedUncached(params: {
  timePeriod: MainFeedTimePeriod
  tip: number
  page: number
  pageSize: number
  refresh?: boolean
}): Promise<MainFeedPage> {
  const { timePeriod, tip, page, pageSize } = params
  const windowBlocks = timeWindowBlocks(timePeriod)
  const minHeight = windowBlocks > 0 && tip > 0 ? Math.max(tip - windowBlocks, 1) : 0

  const active = (
    await loadOverlayLockLikes({
      tip: tip > 0 ? tip : undefined,
      // `bumpOverlayCacheEpoch('locks')` already clears the 5s snapshot, so concurrent
      // period rebuilds (all/100/1k/etc.) share ONE single-flight lock_likes query.
      refresh: false,
    })
  ).filter((like) => like.unlock_height > tip)

  const byPost = new Map<string, RankedPost>()
  for (const like of active) {
    const postTxid = like.post_txid.toLowerCase()
    const existing = byPost.get(postTxid)
    if (existing) {
      existing.totalSats += like.sats_amount
      existing.locks.push(like)
    } else {
      byPost.set(postTxid, {
        postTxid,
        totalSats: like.sats_amount,
        locks: [like],
      })
    }
  }

  const ranked = [...byPost.values()].sort((a, b) => b.totalSats - a.totalSats)
  if (ranked.length === 0) return { data: [], nextPage: null }

  const start = page * pageSize
  const end = start + pageSize
  let pageRows: RankedPost[]
  let hasNextPage: boolean
  let pageOverlays: OverlayFeedPost[]

  if (minHeight === 0) {
    hasNextPage = ranked.length > end
    pageRows = ranked.slice(start, end)
    if (pageRows.length === 0) return { data: [], nextPage: null }
    pageOverlays = await fetchOverlayPostsByTxids(pageRows.map((row) => row.postTxid))
  } else {
    // Walk ranked candidates in small batches, skipping posts whose cached confirmed height is
    // already outside the block window, and stop as soon as we have enough matches for this page + 1.
    const needed = end + 1
    const matched: Array<{ row: RankedPost; overlay: OverlayFeedPost }> = []

    for (let cursor = 0; cursor < ranked.length && matched.length < needed; cursor += WINDOW_SCAN_BATCH_SIZE) {
      const slice = ranked.slice(cursor, cursor + WINDOW_SCAN_BATCH_SIZE)
      const candidates = slice.filter((row) => {
        const cachedHeight = getCachedConfirmedPostHeight(row.postTxid)
        return cachedHeight === undefined || cachedHeight > minHeight
      })
      if (candidates.length === 0) continue

      const fetched = await fetchOverlayPostsByTxids(candidates.map((row) => row.postTxid))
      if (fetched.length === 0) continue

      for (const post of fetched) {
        if (post.height > 0) {
          rememberConfirmedPostHeight(post.txid, post.height, post.timestamp)
        }
      }

      const hasUnconfirmed = fetched.some((post) => post.height <= 0)
      const resolved = hasUnconfirmed
        ? await resolveUnconfirmedPostHeights(fetched)
        : fetched
      for (const post of resolved) {
        if (post.height > 0) {
          rememberConfirmedPostHeight(post.txid, post.height, post.timestamp)
        }
      }

      const overlayByTxid = new Map(resolved.map((post) => [post.txid.toLowerCase(), post]))
      for (const row of candidates) {
        const overlay = overlayByTxid.get(row.postTxid)
        if (!overlay) continue
        if (overlay.height === 0 || overlay.height > minHeight) {
          matched.push({ row, overlay })
          if (matched.length >= needed) break
        }
      }
    }

    hasNextPage = matched.length > end
    const pageMatches = matched.slice(start, end)
    if (pageMatches.length === 0) return { data: [], nextPage: null }
    pageRows = pageMatches.map((entry) => entry.row)
    pageOverlays = pageMatches.map((entry) => entry.overlay)
  }

  // Keep top-rank order rather than overlay response order.
  const rankIndexByTxid = new Map(pageRows.map((row, index) => [row.postTxid, index]))
  pageOverlays.sort(
    (a, b) =>
      (rankIndexByTxid.get(a.txid.toLowerCase()) ?? Number.MAX_SAFE_INTEGER) -
      (rankIndexByTxid.get(b.txid.toLowerCase()) ?? Number.MAX_SAFE_INTEGER)
  )

  const lockSummaryByPost: Record<string, OverlayPostLockSummary> = {}
  for (const row of pageRows) {
    lockSummaryByPost[row.postTxid] = {
      totalSats: row.totalSats,
      count: row.locks.length,
    }
  }

  const data = await hydrateOverlayFeed(pageOverlays, null, {
    heightsResolved: minHeight > 0,
    lockSummaryByPost,
  })
  return {
    data,
    nextPage: hasNextPage ? page + 1 : null,
  }
}

/**
 * Rank posts by active locked sats from the bsv21 overlay, optionally filtered
 * by the post's block height window, then hydrate from bsocial with active lock totals attached.
 */
export async function fetchOverlayTopFeed(params: {
  timePeriod: MainFeedTimePeriod
  blockHeight?: number
  page?: number
  pageSize?: number
  refresh?: boolean
}): Promise<MainFeedPage> {
  const page = Math.max(params.page ?? 0, 0)
  const pageSize = params.pageSize ?? MAIN_FEED_PAGE_SIZE
  const tip =
    params.blockHeight && params.blockHeight > 0
      ? Math.floor(params.blockHeight)
      : await getCachedBlockHeight()

  const key = `${params.timePeriod}:${tip}:${page}:${pageSize}`
  const epoch = `${getOverlayCacheEpoch('posts')}:${getOverlayCacheEpoch('locks')}`

  return getTopFeedCache().getOrLoad(
    key,
    epoch,
    () =>
      loadOverlayTopFeedUncached({
        timePeriod: params.timePeriod,
        tip,
        page,
        pageSize,
      }),
    { forceReload: params.refresh === true }
  )
}
