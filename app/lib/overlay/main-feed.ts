import type { MainFeedTimePeriod, MainFeedType } from '@/app/lib/query-keys'
import {
  MAIN_FEED_PAGE_SIZE,
  normalizePostRow,
  type MainFeedPage,
} from '@/app/lib/posts'

async function fetchOverlayFeedPage(url: string): Promise<MainFeedPage> {
  const response = await fetch(url, { cache: 'no-store' })
  const payload = (await response.json()) as {
    posts?: Record<string, unknown>[]
    nextOffset?: number | null
    error?: string
  }

  if (!response.ok) {
    throw new Error(payload.error || 'Failed to load feed')
  }

  return {
    data: Array.isArray(payload.posts)
      ? payload.posts.map((post) => normalizePostRow(post))
      : [],
    nextPage:
      typeof payload.nextOffset === 'number' ? payload.nextOffset : null,
  }
}

export async function fetchMainFeedPosts(params: {
  feedType: MainFeedType
  blockHeight: number
  timePeriod: MainFeedTimePeriod
  page?: number
  refresh?: boolean
}): Promise<MainFeedPage> {
  const { feedType, blockHeight, timePeriod, page = 0, refresh = false } = params

  if (feedType === 'top') {
    const search = new URLSearchParams({
      period: timePeriod,
      page: String(page),
      limit: String(MAIN_FEED_PAGE_SIZE),
    })
    if (blockHeight > 0) {
      search.set('blockHeight', String(blockHeight))
    }
    if (refresh) {
      search.set('refresh', '1')
    }
    return fetchOverlayFeedPage(`/api/overlay/feed/top?${search}`)
  }

  const search = new URLSearchParams({
    limit: String(MAIN_FEED_PAGE_SIZE),
    offset: String(page),
  })
  if (blockHeight > 0) {
    search.set('blockHeight', String(blockHeight))
  }
  if (refresh) {
    search.set('refresh', '1')
  }
  return fetchOverlayFeedPage(`/api/overlay/feed/new?${search}`)
}
