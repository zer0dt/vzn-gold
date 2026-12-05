import { getCachedBlockHeight } from '@/app/lib/block-height'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import { SingleFlightCache } from '@/app/lib/overlay/single-flight-cache'
import { MAIN_FEED_PAGE_SIZE, type MainFeedPage } from '@/app/lib/posts'

const NEW_FEED_CACHE_TTL_MS = 120_000
const NEW_FEED_CACHE_MAX_ENTRIES = 128

const globalNewFeedCache = globalThis as typeof globalThis & {
  __vznNewFeedCache?: SingleFlightCache<MainFeedPage>
}

function getNewFeedCache(): SingleFlightCache<MainFeedPage> {
  return (globalNewFeedCache.__vznNewFeedCache ??= new SingleFlightCache<MainFeedPage>({
    maxEntries: NEW_FEED_CACHE_MAX_ENTRIES,
    ttlMs: NEW_FEED_CACHE_TTL_MS,
  }))
}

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
  const tip =
    params.blockHeight && params.blockHeight > 0
      ? Math.floor(params.blockHeight)
      : await getCachedBlockHeight().catch(() => 0)

  const key = `${app}:${tip}:${offset}:${limit}`
  const epoch = `${getOverlayCacheEpoch('posts')}:${getOverlayCacheEpoch('locks')}`

  // Even when `refresh` is requested, coalesce concurrent rebuilds via single-flight
  // so an SSE burst or repeated `?refresh=1` cannot stampede MongoDB/SQLite.
  return getNewFeedCache().getOrLoad(
    key,
    epoch,
    () =>
      loadOverlayNewFeedUncached({
        limit,
        offset,
        app,
        blockHeight: tip > 0 ? tip : undefined,
      }),
    { forceReload: params.refresh === true }
  )
}
