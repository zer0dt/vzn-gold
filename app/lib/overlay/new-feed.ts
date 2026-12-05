import { unstable_cache } from 'next/cache'

import { getCachedBlockHeight } from '@/app/lib/block-height'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import { MAIN_FEED_PAGE_SIZE, type MainFeedPage } from '@/app/lib/posts'

async function loadOverlayNewFeedUncached(params: {
  limit: number
  offset: number
  app: string
  blockHeight?: number
}): Promise<MainFeedPage> {
  const { limit, offset, app } = params
  const [batch, tip] = await Promise.all([
    fetchRecentOverlayPosts({ limit, offset, app }),
    params.blockHeight && params.blockHeight > 0
      ? Promise.resolve(params.blockHeight)
      : getCachedBlockHeight().catch(() => 0),
  ])
  const posts = await hydrateOverlayFeed(batch, null, {
    sortByRecency: true,
    tipHeight: tip > 0 ? tip : undefined,
  })
  const overlayExhausted = batch.length < limit

  return {
    data: posts,
    nextPage: overlayExhausted ? null : offset + batch.length,
  }
}

const loadCachedOverlayNewFeedPage = unstable_cache(
  async (
    limit: number,
    offset: number,
    app: string,
    tip: number,
    postsEpoch: number,
    locksEpoch: number
  ): Promise<MainFeedPage> => {
    void postsEpoch
    void locksEpoch
    return loadOverlayNewFeedUncached({ limit, offset, app, blockHeight: tip })
  },
  ['vzn-overlay-new-feed'],
  { revalidate: 120, tags: ['new-feed', 'lock-likes'] }
)

export async function fetchOverlayNewFeed(params: {
  limit?: number
  offset?: number
  app?: string
  blockHeight?: number
  refresh?: boolean
}): Promise<MainFeedPage> {
  const limit = Math.min(Math.max(params.limit ?? MAIN_FEED_PAGE_SIZE, 1), 50)
  const offset = Math.max(params.offset ?? 0, 0)
  const app = params.app?.trim() || DEFAULT_APP_NAME

  if (params.refresh) {
    return loadOverlayNewFeedUncached({
      limit,
      offset,
      app,
      blockHeight: params.blockHeight,
    })
  }

  const tip =
    params.blockHeight && params.blockHeight > 0
      ? Math.floor(params.blockHeight)
      : await getCachedBlockHeight().catch(() => 0)

  return loadCachedOverlayNewFeedPage(
    limit,
    offset,
    app,
    tip,
    getOverlayCacheEpoch('posts'),
    getOverlayCacheEpoch('locks')
  )
}
