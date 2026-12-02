import { Suspense } from 'react'
import { HydrationBoundary, QueryClient, dehydrate } from '@tanstack/react-query'

import Feed from '@/app/components/Feed'
import FeedSkeleton from '@/app/components/FeedSkeleton'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { fetchOverlayNewFeed } from '@/app/lib/overlay/new-feed'
import { fetchOverlayTopFeed } from '@/app/lib/overlay/top-feed'
import { MAIN_FEED_PAGE_SIZE, type MainFeedPage } from '@/app/lib/posts'
import {
  feedQueryKeys,
  type MainFeedTimePeriod,
  type MainFeedType,
} from '@/app/lib/query-keys'

export const dynamic = 'force-dynamic'

const DEFAULT_TOP_PERIOD: MainFeedTimePeriod = '100'

async function InitialFeed({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  const resolvedParams = await searchParams
  const rawTab = Array.isArray(resolvedParams.tab)
    ? resolvedParams.tab[0]
    : resolvedParams.tab
  const initialTab: MainFeedType = rawTab === 'top' ? 'top' : 'new'

  const queryClient = new QueryClient()
  const tipHeight = await getCachedBlockHeight().catch(() => 0)

  if (tipHeight > 0) {
    queryClient.setQueryData(['blockHeight'], tipHeight)
  }

  try {
    if (initialTab === 'top' && tipHeight > 0) {
      await queryClient.prefetchInfiniteQuery({
        queryKey: feedQueryKeys.top(DEFAULT_TOP_PERIOD),
        queryFn: ({ pageParam = 0 }) =>
          fetchOverlayTopFeed({
            timePeriod: DEFAULT_TOP_PERIOD,
            blockHeight: tipHeight,
            page: pageParam as number,
            pageSize: MAIN_FEED_PAGE_SIZE,
          }),
        initialPageParam: 0,
        getNextPageParam: (lastPage: MainFeedPage) => lastPage.nextPage ?? undefined,
      })
    } else if (initialTab === 'new') {
      await queryClient.prefetchInfiniteQuery({
        queryKey: feedQueryKeys.new(),
        queryFn: ({ pageParam = 0 }) =>
          fetchOverlayNewFeed({
            limit: MAIN_FEED_PAGE_SIZE,
            offset: pageParam as number,
            blockHeight: tipHeight > 0 ? tipHeight : undefined,
          }),
        initialPageParam: 0,
        getNextPageParam: (lastPage: MainFeedPage) => lastPage.nextPage ?? undefined,
      })
    }
  } catch (error) {
    // Allow client React Query to retry if the overlay is temporarily unreachable.
    console.warn('[Home] SSR feed prefetch failed:', error)
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <Feed initialTab={initialTab} initialBlockHeight={tipHeight} />
    </HydrationBoundary>
  )
}

export default function Home({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}) {
  return (
    <div className="max-w-2xl mx-auto py-0 sm:py-0">
      <Suspense fallback={<FeedSkeleton />}>
        <InitialFeed searchParams={searchParams} />
      </Suspense>
    </div>
  )
}
