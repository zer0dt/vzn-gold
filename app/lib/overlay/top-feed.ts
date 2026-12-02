import type { MainFeedTimePeriod } from '@/app/lib/query-keys'
import {
  fetchOverlayPostsByTxids,
  resolveUnconfirmedPostHeights,
} from '@/app/lib/overlay/bsocial'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import {
  loadOverlayLockLikes,
  type OverlayLockLike,
} from '@/app/lib/overlay/lock-likes'
import {
  MAIN_FEED_PAGE_SIZE,
  timeWindowBlocks,
  type MainFeedPage,
} from '@/app/lib/posts'

type RankedPost = {
  postTxid: string
  totalSats: number
  locks: OverlayLockLike[]
}

async function tipHeight(): Promise<number> {
  try {
    const response = await fetch(
      'https://api.whatsonchain.com/v1/bsv/main/chain/info',
      { cache: 'no-store' }
    )
    if (!response.ok) return 0
    const data = (await response.json()) as { blocks?: number }
    return typeof data.blocks === 'number' ? data.blocks : 0
  } catch {
    return 0
  }
}

/**
 * Rank posts by active locked sats from the bsv21 overlay, optionally filtered
 * by the post's block height window, then hydrate from bsocial.
 */
export async function fetchOverlayTopFeed(params: {
  timePeriod: MainFeedTimePeriod
  blockHeight?: number
  page?: number
  pageSize?: number
}): Promise<MainFeedPage> {
  const page = Math.max(params.page ?? 0, 0)
  const pageSize = params.pageSize ?? MAIN_FEED_PAGE_SIZE
  const tip = params.blockHeight && params.blockHeight > 0
    ? params.blockHeight
    : await tipHeight()
  const windowBlocks = timeWindowBlocks(params.timePeriod)
  const minHeight = windowBlocks > 0 && tip > 0 ? Math.max(tip - windowBlocks, 1) : 0

  const active = (await loadOverlayLockLikes()).filter(
    (like) => like.unlock_height > tip
  )

  const byPost = new Map<string, RankedPost>()
  for (const like of active) {
    const existing = byPost.get(like.post_txid)
    if (existing) {
      existing.totalSats += like.sats_amount
      existing.locks.push(like)
    } else {
      byPost.set(like.post_txid, {
        postTxid: like.post_txid,
        totalSats: like.sats_amount,
        locks: [like],
      })
    }
  }

  const ranked = [...byPost.values()].sort((a, b) => b.totalSats - a.totalSats)
  if (ranked.length === 0) return { data: [], nextPage: null }

  let pageRows: RankedPost[]
  let totalFiltered: number
  let pageOverlays: Awaited<ReturnType<typeof fetchOverlayPostsByTxids>>

  if (minHeight === 0) {
    totalFiltered = ranked.length
    pageRows = ranked.slice(page * pageSize, page * pageSize + pageSize)
    if (pageRows.length === 0) return { data: [], nextPage: null }
    pageOverlays = await fetchOverlayPostsByTxids(pageRows.map((row) => row.postTxid))
  } else {
    const overlayPosts = await resolveUnconfirmedPostHeights(
      await fetchOverlayPostsByTxids(ranked.map((row) => row.postTxid))
    )
    const heightByTxid = new Map(overlayPosts.map((post) => [post.txid, post.height]))
    const filtered = ranked.filter((row) => {
      const height = heightByTxid.get(row.postTxid)
      if (height === undefined) return false
      return height === 0 || height > minHeight
    })
    totalFiltered = filtered.length
    pageRows = filtered.slice(page * pageSize, page * pageSize + pageSize)
    if (pageRows.length === 0) return { data: [], nextPage: null }

    const pageTxids = new Set(pageRows.map((row) => row.postTxid))
    pageOverlays = overlayPosts.filter((post) => pageTxids.has(post.txid))
  }

  // Keep top-rank order rather than overlay response order.
  pageOverlays.sort(
    (a, b) =>
      pageRows.findIndex((row) => row.postTxid === a.txid) -
      pageRows.findIndex((row) => row.postTxid === b.txid)
  )

  const data = await hydrateOverlayFeed(pageOverlays, null)
  return {
    data,
    nextPage: (page + 1) * pageSize < totalFiltered ? page + 1 : null,
  }
}
