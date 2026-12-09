'use client'

import { useEffect, useState, useRef, useMemo, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { Loader2 } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Tabs, TabsList, TabsTrigger } from "@/app/components/ui/tabs"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import {
  clearFeedRestorePending,
  peekPendingFeedScrollState,
  saveFeedScrollState,
} from '@/app/lib/feed-scroll'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'

import { cn } from '@/app/lib/utils'
import { PostSkeleton } from "./PostSkeleton"
import { Post as FeedPost } from './Post/index'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import { useOverlayNewPosts } from '@/app/hooks/useOverlayNewPosts'
import {
  TOP_TIME_PERIODS,
  feedQueryKeys,
  type MainFeedTimePeriod,
  type MainFeedType,
} from '@/app/lib/query-keys'
import { fetchMainFeedPosts } from '@/app/lib/overlay/main-feed'
import {
  patchLockSummariesAcrossPostCaches,
  type HydratedPost,
  type LockLikeSummary,
  type MainFeedPage,
} from '@/app/lib/posts'

type FeedType = MainFeedType
type TimePeriod = MainFeedTimePeriod

type FeedProps = {
  initialTab?: FeedType
  initialBlockHeight?: number
}

const NEW_FEED_QUERY_KEY = feedQueryKeys.new()

const feedTabsTriggerClassName =
  "relative rounded-full font-semibold uppercase tracking-[0.12em] transition-colors duration-200 ease-out focus-visible:ring-amber-400/45 data-[state=active]:bg-transparent data-[state=active]:shadow-none"

const getPostsQueryKey = (
  feedType: FeedType,
  timePeriod: TimePeriod
) => feedQueryKeys.byType(feedType, timePeriod)

const fetchPosts = async (
  type: FeedType,
  blockHeight: number,
  timePeriod?: TimePeriod,
  page = 0,
  refresh = false
) =>
  fetchMainFeedPosts({
    feedType: type,
    blockHeight,
    timePeriod: timePeriod ?? 'all',
    page,
    refresh,
  })

export default function Feed({ initialTab: ssrInitialTab, initialBlockHeight }: FeedProps = {}) {
  const searchParams = useSearchParams()
  const initialTab: FeedType =
    ssrInitialTab ?? (searchParams?.get('tab') === 'top' ? 'top' : 'new')
  const [activeTab, setActiveTab] = useState<FeedType>(initialTab)
  const [timePeriod, setTimePeriod] = useState<TimePeriod>("all")
  const reduceMotion = useReducedMotion()
  const { blockHeight: contextBlockHeight } = useBlockHeightContext()
  const currentBlockHeight = contextBlockHeight || initialBlockHeight || 0
  const queryClient = useQueryClient()
  const forceNextRefreshRef = useRef(false)
  const pendingNewTabRefreshRef = useRef(false)

  const [newPostsCount, setNewPostsCount] = useState(0)
  const [isRefreshingNewFeed, setIsRefreshingNewFeed] = useState(false)

  const previousActiveTabRef = useRef<FeedType | null>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const pendingRestoreRef = useRef<{
    windowY: number
    containerY: number
    tab: FeedType
    timePeriod: TimePeriod
  } | null>(null)
  const latestScrollRef = useRef({ windowY: 0, containerY: 0 })

  // If returning to the feed via Back button / browser popstate, restore tab + timePeriod + queue scroll position
  useEffect(() => {
    const pending = peekPendingFeedScrollState()
    if (!pending) return
    pendingRestoreRef.current = {
      windowY: pending.windowY,
      containerY: pending.containerY,
      tab: pending.tab,
      timePeriod: pending.timePeriod,
    }
    if (pending.tab !== activeTab) {
      setActiveTab(pending.tab)
    }
    if (pending.timePeriod !== timePeriod) {
      setTimePeriod(pending.timePeriod)
    }
  }, [])

  // Track both mobile inner container scrollTop and desktop window.scrollY; persist tab/period + scroll on change, scroll, & unmount
  useEffect(() => {
    const container = scrollContainerRef.current

    if (pendingRestoreRef.current === null) {
      const { windowY, containerY } = latestScrollRef.current
      saveFeedScrollState({
        windowY,
        containerY,
        tab: activeTab,
        timePeriod,
      })
    }

    const syncScroll = () => {
      const windowY = window.scrollY
      const containerY = container?.scrollTop ?? 0
      latestScrollRef.current = { windowY, containerY }
      if (pendingRestoreRef.current !== null) return
      saveFeedScrollState({
        windowY,
        containerY,
        tab: activeTab,
        timePeriod,
      })
    }

    window.addEventListener('scroll', syncScroll, { passive: true })
    container?.addEventListener('scroll', syncScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', syncScroll)
      container?.removeEventListener('scroll', syncScroll)
      if (pendingRestoreRef.current !== null) return
      const { windowY, containerY } = latestScrollRef.current
      saveFeedScrollState({
        windowY,
        containerY,
        tab: activeTab,
        timePeriod,
      })
    }
  }, [activeTab, timePeriod])

  const scrollFeedToTop = useCallback(() => {
    const container = scrollContainerRef.current
    if (container) {
      container.scrollTop = 0
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
    latestScrollRef.current = { windowY: 0, containerY: 0 }
  }, [])

  useEffect(() => {
    if (activeTab !== 'new') {
      setNewPostsCount(0)
    }
  }, [activeTab])

  const postsQueryKey = useMemo(
    () => getPostsQueryKey(activeTab, timePeriod),
    [activeTab, timePeriod]
  )

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isFetching,
    refetch: refetchActiveFeed,
  } = useInfiniteQuery({
    queryKey: postsQueryKey,
    queryFn: ({ pageParam = 0 }): Promise<MainFeedPage> => {
      const page = pageParam as number
      const shouldRefresh = page === 0 && forceNextRefreshRef.current
      if (shouldRefresh) forceNextRefreshRef.current = false
      return fetchPosts(activeTab, currentBlockHeight, timePeriod, page, shouldRefresh)
    },
    getNextPageParam: (lastPage): number | undefined =>
      lastPage.nextPage ?? undefined,
    initialPageParam: 0 as number,
    staleTime: 1000 * 60 * 1,
    gcTime: 1000 * 60 * 5,
    enabled: !!currentBlockHeight || activeTab === 'new',
  })

  // Apply queued scroll restoration once the restored tab + timePeriod pages are rendered
  useEffect(() => {
    const target = pendingRestoreRef.current
    if (
      !target ||
      activeTab !== target.tab ||
      timePeriod !== target.timePeriod ||
      !data?.pages?.length
    ) {
      return
    }

    let cancelled = false
    let raf2 = 0
    let settleTimer: ReturnType<typeof setTimeout> | null = null

    const applyScroll = () => {
      const container = scrollContainerRef.current
      if (container && target.containerY > 0) {
        container.scrollTop = target.containerY
      }
      if (target.windowY > 0) {
        window.scrollTo({ top: target.windowY, left: 0, behavior: 'auto' })
      }
      latestScrollRef.current = {
        windowY: window.scrollY,
        containerY: container?.scrollTop ?? 0,
      }
    }

    const raf1 = requestAnimationFrame(() => {
      if (cancelled) return
      applyScroll()
      raf2 = requestAnimationFrame(() => {
        if (cancelled) return
        applyScroll()
        settleTimer = setTimeout(() => {
          if (cancelled) return
          applyScroll()
          pendingRestoreRef.current = null
          clearFeedRestorePending()
        }, 80)
      })
    })

    return () => {
      cancelled = true
      cancelAnimationFrame(raf1)
      if (raf2) cancelAnimationFrame(raf2)
      if (settleTimer) clearTimeout(settleTimer)
    }
  }, [data?.pages?.length, activeTab, timePeriod])

  useEffect(() => {
    if (
      activeTab === 'new' &&
      previousActiveTabRef.current !== 'new' &&
      previousActiveTabRef.current !== null &&
      pendingRestoreRef.current === null
    ) {
      setNewPostsCount(0)
      scrollFeedToTop()
      if (pendingNewTabRefreshRef.current) {
        pendingNewTabRefreshRef.current = false
        setIsRefreshingNewFeed(true)
        void queryClient
          .refetchQueries({ queryKey: NEW_FEED_QUERY_KEY, exact: true })
          .catch((error) => {
            console.error("Error refreshing 'new' feed on tab switch:", error)
          })
          .finally(() => {
            requestAnimationFrame(() => {
              scrollFeedToTop()
            })
            setIsRefreshingNewFeed(false)
          })
      }
    }
    previousActiveTabRef.current = activeTab
  }, [activeTab, queryClient, scrollFeedToTop])

  const posts: HydratedPost[] = useMemo(() => {
    const flatPosts =
      data?.pages.flatMap((page) => page.data).filter((post): post is HydratedPost => !!post) ??
      []
    const seenTxids = new Set<string>()
    const uniquePosts = flatPosts.filter((post: HydratedPost) => {
      if (post?.txid && !seenTxids.has(post.txid)) {
        seenTxids.add(post.txid)
        return true
      }
      return false
    })
    return uniquePosts
  }, [data?.pages])

  const knownNewFeedTxids = useMemo(() => {
    const newFeed = queryClient.getQueryData<InfiniteData<MainFeedPage, number>>(NEW_FEED_QUERY_KEY)
    const fromCache = (newFeed?.pages.flatMap((page) => page.data) ?? [])
      .map((post) => post?.txid)
      .filter((txid): txid is string => !!txid)
    // While viewing NEW, also seed from the rendered list (same query).
    if (activeTab === 'new') {
      return posts.map((post) => post.txid).filter(Boolean)
    }
    return fromCache
  }, [queryClient, data?.pages, posts, activeTab])

  const handleOverlayNewPostTxid = useCallback((txid: string) => {
    const currentFeedData = queryClient.getQueryData<InfiniteData<MainFeedPage, number>>(NEW_FEED_QUERY_KEY)
    const isAlreadyPresent = currentFeedData?.pages
      .flatMap((page) => page.data)
      .some((post) => post.txid === txid)
    if (isAlreadyPresent) return

    const containerTop = scrollContainerRef.current?.scrollTop ?? 0
    const windowTop = typeof window !== 'undefined' ? window.scrollY : 0
    const nearTop = containerTop < 120 && windowTop < 120

    if (activeTab === 'new' && nearTop) {
      setNewPostsCount(0)
      // Server-side SSE invalidator already bumped postsEpoch; use the shared
      // single-flight feed cache instead of forcing an uncached refresh=1 storm.
      void queryClient.refetchQueries({ queryKey: NEW_FEED_QUERY_KEY, exact: true })
      return
    }

    setNewPostsCount((prev) => prev + 1)
    if (activeTab !== 'new') {
      // Mark NEW stale so it pulls from the server's single-flight cache when the
      // user actually switches tabs, instead of firing N background refetches on TOP.
      void queryClient.invalidateQueries({
        queryKey: NEW_FEED_QUERY_KEY,
        exact: true,
        refetchType: 'none',
      })
    }
  }, [queryClient, activeTab])

  // Twetch/mempool admits land on the bsocial overlay — watch the overlay tip.
  useOverlayNewPosts({
    enabled: true,
    ready: true,
    knownTxids: knownNewFeedTxids,
    onNewPostTxid: handleOverlayNewPostTxid,
  })

  const observerTarget = useRef<HTMLDivElement>(null)

  const pullRafRef = useRef<number | null>(null);
  const pendingPullDistanceRef = useRef(0);
  const lastAppliedPullDistanceRef = useRef(0);
  const tabSwitchCooldownUntilRef = useRef(0);

  const [isPulling, setIsPulling] = useState(false);
  const [pullDistance, setPullDistance] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const touchStartY = useRef<number>(0);
  const PULL_THRESHOLD = 70; // Minimum pull distance to trigger refresh
  const MIN_REFRESH_TIME = 800; // Minimum time to show spinner (ms)

  const handleObserver = useCallback(
    (entries: IntersectionObserverEntry[]) => {
      const target = entries[0]
      if (Date.now() < tabSwitchCooldownUntilRef.current) return
      if (
        target.isIntersecting &&
        hasNextPage &&
        !isFetchingNextPage &&
        !isLoading &&
        posts.length > 0
      ) {
        fetchNextPage()
      }
    },
    [fetchNextPage, hasNextPage, isFetchingNextPage, isLoading, posts.length]
  )

  useEffect(() => {
    const rootContainer = scrollContainerRef.current;
    const observer = new IntersectionObserver(handleObserver, {
      root: rootContainer, // observe against the feed scroll container
      rootMargin: '0px 0px 800px 0px', // Increase bottom margin substantially
      threshold: 0.1 // Trigger when 10% visible
    })
    const currentTarget = observerTarget.current

    if (currentTarget) {
      observer.observe(currentTarget)
    }

    return () => {
      if (currentTarget) {
        observer.unobserve(currentTarget)
      }
    }
  }, [handleObserver])

  useEffect(() => {
    return () => {
      if (pullRafRef.current != null) {
        cancelAnimationFrame(pullRafRef.current);
        pullRafRef.current = null;
      }
    };
  }, []);


  const mountedPostTxidsRef = useRef<string[]>([])
  mountedPostTxidsRef.current = posts.map((post) => post.txid).filter(Boolean)
  const mintSummarySeqRef = useRef(0)

  const handleNewMint = useCallback(() => {
    // Batch-refresh active lock totals for mounted posts in ONE lightweight summary request,
    // bypassing CloudFront's 5s/30s cache so back-to-back mints never regress totals,
    // then only invalidate Lock Terminal details for posts whose totals actually changed.
    const txids = mountedPostTxidsRef.current.slice(0, 100)
    if (txids.length > 0) {
      const seq = ++mintSummarySeqRef.current
      const params = new URLSearchParams({
        post: txids.join(','),
        summary: '1',
        refresh: '1',
      })
      if (currentBlockHeight > 0) {
        params.set('tip', String(currentBlockHeight))
      }
      void fetch(`/api/overlay/lock-likes?${params.toString()}`, { cache: 'no-store' })
        .then(async (res) => {
          if (!res.ok || seq !== mintSummarySeqRef.current) return
          const payload = (await res.json()) as {
            summariesByPost?: Record<string, LockLikeSummary>
          }
          if (!payload.summariesByPost || seq !== mintSummarySeqRef.current) return
          const changed = patchLockSummariesAcrossPostCaches(
            queryClient,
            payload.summariesByPost
          )
          for (const txid of changed) {
            void queryClient.invalidateQueries({ queryKey: ['lock-likes', txid] })
          }
        })
        .catch(() => {})
    }

    // Mark all TOP periods stale, but only refetch the currently active period so
    // each mint does not multiply into 5x simultaneous feed refetches per viewer.
    for (const period of TOP_TIME_PERIODS) {
      void queryClient.invalidateQueries({
        queryKey: getPostsQueryKey('top', period),
        exact: true,
        refetchType: 'active',
      })
    }
  }, [queryClient, currentBlockHeight])

  useMinterStream({ enabled: true, onMint: handleNewMint })

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    if (scrollContainerRef.current?.scrollTop === 0 && !isRefreshing) {
      touchStartY.current = e.touches[0].clientY;
      pendingPullDistanceRef.current = 0;
      lastAppliedPullDistanceRef.current = 0;
    }
  }, [isRefreshing]);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (!scrollContainerRef.current || isRefreshing) return;
    
    const scrollTop = scrollContainerRef.current.scrollTop;
    if (scrollTop > 0) {
      // Not at top, reset pull state
      if (isPulling) {
        setIsPulling(false);
        setPullDistance(0);
      }
      return;
    }

    const touchY = e.touches[0].clientY;
    const diff = touchY - touchStartY.current;
    
    if (diff > 10) { // Small threshold to prevent accidental triggers
      // Pulling down at top of scroll
      setIsPulling(true);
      // Apply resistance - diminishing returns as you pull further
      const resistance = Math.max(0.3, 1 - diff / 500);
      const nextDistance = Math.min(diff * resistance, PULL_THRESHOLD * 1.8);
      if (Math.abs(nextDistance - lastAppliedPullDistanceRef.current) < 1) return;

      pendingPullDistanceRef.current = nextDistance;
      if (pullRafRef.current != null) return;

      pullRafRef.current = requestAnimationFrame(() => {
        pullRafRef.current = null;
        lastAppliedPullDistanceRef.current = pendingPullDistanceRef.current;
        setPullDistance(pendingPullDistanceRef.current);
      });
    }
  }, [isRefreshing, isPulling]);

  const handleTouchEnd = useCallback(async () => {
    if (!isPulling) return;
    
    if (pullDistance >= PULL_THRESHOLD && !isRefreshing) {
      // Trigger refresh - keep pull indicator visible
      setIsRefreshing(true);
      setPullDistance(PULL_THRESHOLD); // Lock at threshold position
      setIsPulling(false);

      const refreshStartTime = Date.now();
      
      try {
        forceNextRefreshRef.current = true
        await queryClient.refetchQueries({ queryKey: postsQueryKey, exact: true });
        
        // Reset new posts count if on 'new' tab
        if (activeTab === 'new') {
          setNewPostsCount(0);
        }
      } catch (error) {
        console.error("[Pull-to-Refresh] Error:", error);
      }
      
      // Ensure minimum visible time for spinner
      const elapsed = Date.now() - refreshStartTime;
      const remainingTime = Math.max(0, MIN_REFRESH_TIME - elapsed);
      
      await new Promise(resolve => setTimeout(resolve, remainingTime));
      
      // Smoothly animate out
      setIsRefreshing(false);
      setPullDistance(0);
      lastAppliedPullDistanceRef.current = 0;
    } else {
      // Not past threshold - smoothly reset
      setIsPulling(false);
      setPullDistance(0);
      lastAppliedPullDistanceRef.current = 0;
    }
  }, [isPulling, pullDistance, isRefreshing, postsQueryKey, activeTab, queryClient]);

  const previousBlockHeightRef = useRef<number>(currentBlockHeight);

  useEffect(() => {
    if (currentBlockHeight <= 0) return;
    if (previousBlockHeightRef.current === 0) {
      // First resolution from 0 → tip: seed without triggering a spurious refetch storm.
      previousBlockHeightRef.current = currentBlockHeight;
      return;
    }
    if (currentBlockHeight !== previousBlockHeightRef.current) {
      queryClient.invalidateQueries({
        queryKey: ['posts', 'top'],
        refetchType: 'active',
      });
      previousBlockHeightRef.current = currentBlockHeight;
    }
  }, [currentBlockHeight, queryClient]);

  const showLoadingSkeleton =
    isLoading &&
    !(data as InfiniteData<MainFeedPage, number> | undefined)?.pages?.length;

  const handleTabChange = (value: string) => {
    const newTab = value as FeedType
    pendingRestoreRef.current = null
    clearFeedRestorePending()
    tabSwitchCooldownUntilRef.current = Date.now() + 500
    if (newTab !== activeTab) {
      scrollFeedToTop()
    }
    if (newTab === 'new' && activeTab !== 'new') {
      const hadPendingPosts = newPostsCount > 0
      setNewPostsCount(0)
      if (hadPendingPosts) {
        pendingNewTabRefreshRef.current = true
        setIsRefreshingNewFeed(true)
      }
    }
    setActiveTab(newTab)
  }

  const handleTimePeriodChange = (value: string) => {
    const nextPeriod = value as TimePeriod
    pendingRestoreRef.current = null
    clearFeedRestorePending()
    tabSwitchCooldownUntilRef.current = Date.now() + 500
    if (nextPeriod !== timePeriod) {
      scrollFeedToTop()
    }
    setTimePeriod(nextPeriod)
  }

  const showNewPosts = useCallback(async () => {
    setNewPostsCount(0)
    setIsRefreshingNewFeed(true)
    scrollFeedToTop()

    try {
      forceNextRefreshRef.current = true
      await queryClient.refetchQueries({ queryKey: NEW_FEED_QUERY_KEY, exact: true })
    } catch (error) {
      console.error("Error refetching 'new' feed:", error)
    } finally {
      // Re-assert after layout settles from the refreshed list.
      requestAnimationFrame(() => {
        scrollFeedToTop()
      })
      setIsRefreshingNewFeed(false)
    }
  }, [queryClient, scrollFeedToTop])

  const handleNewTabClick = () => {
    // Re-clicking NEW while already on it: jump to top and pull fresh posts.
    // Switching from TOP → NEW is handled by the activeTab effect above.
    if (activeTab !== 'new') return
    void showNewPosts()
  }

  const hasPendingNewPosts =
    newPostsCount > 0 && !isRefreshingNewFeed && !(isRefreshing && activeTab === 'new')

  const renderNewTabLabel = () => {
    const showSpinner = isRefreshingNewFeed || (isRefreshing && activeTab === 'new')
    return (
      <span className="flex items-center gap-1.5">
        <span className="relative inline-flex items-center justify-center">
          <span className={showSpinner ? 'invisible' : undefined}>New</span>
          {showSpinner && (
            <Loader2 className="absolute h-4 w-4 animate-spin" aria-label="Refreshing new feed" />
          )}
        </span>
        {hasPendingNewPosts && (
          <span
            className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-amber-950 shadow-[0_0_0_1px_rgba(251,191,36,0.45)] animate-pulse"
            aria-label={`${newPostsCount} new posts`}
          >
            {newPostsCount > 99 ? '99+' : newPostsCount}
          </span>
        )}
      </span>
    )
  }

  const renderTopTabLabel = () => {
    const showSpinner = isRefreshing && activeTab === 'top'
    return (
      <span className="relative inline-flex items-center justify-center">
        <span className={showSpinner ? 'invisible' : undefined}>Top</span>
        {showSpinner && (
          <Loader2 className="absolute h-4 w-4 animate-spin" aria-label="Refreshing top feed" />
        )}
      </span>
    )
  }

  return (
    <div className="relative bg-transparent lg:flex lg:h-screen lg:flex-col lg:pt-0">
      {/* --- Mobile Floating Tabs Header --- */}
      <div className="fixed top-2 left-1/2 transform -translate-x-1/2 z-40 block lg:hidden w-full px-3 pointer-events-none"> {/* Make parent full width and disable its pointer events */}

        {/* Tabs Container (Rendered first) with frosted tabs only (no full-width bg) */}
        <div className="w-full">
          {/* Make this container allow pointer events */}
          <div className="w-fit max-w-[calc(100vw-2rem)] mx-auto px-4 py-0.5 bg-transparent border-0 rounded-none shadow-none pointer-events-auto">
          {/* Inner container for flex layout of tabs */}
          <div className="flex flex-col items-center space-y-1">
            {/* Main Feed Tabs */}
            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <LiquidGlassCard className="rounded-full p-1">
                <TabsList className="flex h-auto gap-1 bg-transparent p-0">
                  <TabsTrigger
                    value="new"
                    onClick={handleNewTabClick}
                    className={cn(
                      feedTabsTriggerClassName,
                      "px-4 py-1.5 text-xs",
                      activeTab === 'new'
                        ? "text-amber-800 dark:text-amber-200"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {activeTab === 'new' && (
                      <motion.span
                        layoutId="home-feed-tab-mobile"
                        aria-hidden
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 420, damping: 32 }
                        }
                        className="pointer-events-none absolute inset-0"
                      >
                        <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                      </motion.span>
                    )}
                    <span className="relative z-10">{renderNewTabLabel()}</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="top"
                    className={cn(
                      feedTabsTriggerClassName,
                      "px-4 py-1.5 text-xs",
                      activeTab === 'top'
                        ? "text-amber-800 dark:text-amber-200"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {activeTab === 'top' && (
                      <motion.span
                        layoutId="home-feed-tab-mobile"
                        aria-hidden
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: 'spring', stiffness: 420, damping: 32 }
                        }
                        className="pointer-events-none absolute inset-0"
                      >
                        <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                      </motion.span>
                    )}
                    <span className="relative z-10 flex items-center justify-center">
                      {renderTopTabLabel()}
                    </span>
                  </TabsTrigger>
                </TabsList>
              </LiquidGlassCard>
            </Tabs>
            
            {/* Add Block Window Tabs for Top Feed on Mobile */}
            <AnimatePresence initial={false}>
              {activeTab === "top" && (
                <motion.div
                  key="mobile-top-periods"
                  initial={reduceMotion ? false : { opacity: 0, y: -6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
                  }
                >
                  <Tabs value={timePeriod} onValueChange={handleTimePeriodChange}>
                    <LiquidGlassCard className="mt-1 rounded-full p-1">
                      <TabsList className="flex h-auto gap-0.5 bg-transparent p-0">
                        {[
                          { value: '100', label: '100' },
                          { value: '1k', label: '1K' },
                          { value: '5k', label: '5K' },
                          { value: '50k', label: '50K' },
                          { value: 'all', label: 'all' },
                        ].map((tp) => (
                          <TabsTrigger
                            key={tp.value}
                            value={tp.value}
                            className={cn(
                              feedTabsTriggerClassName,
                              "px-2.5 py-1 text-[10px] tracking-[0.14em]",
                              timePeriod === tp.value
                                ? "text-amber-800 dark:text-amber-200"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {timePeriod === tp.value && (
                              <motion.span
                                layoutId="home-top-period-mobile"
                                aria-hidden
                                transition={
                                  reduceMotion
                                    ? { duration: 0 }
                                    : { type: 'spring', stiffness: 420, damping: 32 }
                                }
                                className="pointer-events-none absolute inset-0"
                              >
                                <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                              </motion.span>
                            )}
                            <span className="relative z-10">{tp.label}</span>
                          </TabsTrigger>
                        ))}
                      </TabsList>
                    </LiquidGlassCard>
                  </Tabs>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        </div>
      </div>

      {/* --- Desktop Floating Tabs Header (over outer canvas) --- */}
      <div className="hidden shrink-0 lg:block">

        {/* Container for tabs */}
        <div className="flex flex-col px-3 pt-4 pb-3 sm:px-4 space-y-1.5 max-w-4xl mx-auto">
          {/* Main Feed Tabs */}
          <Tabs value={activeTab} onValueChange={handleTabChange}>
             <LiquidGlassCard className="mx-auto w-full max-w-[420px] rounded-full p-1">
               <TabsList className="grid h-auto w-full grid-cols-2 bg-transparent p-0">
                 <TabsTrigger
                   value="new"
                   onClick={handleNewTabClick}
                   className={cn(
                     feedTabsTriggerClassName,
                     "py-1.5 text-xs",
                     activeTab === 'new'
                       ? "text-amber-800 dark:text-amber-200"
                       : "text-muted-foreground hover:text-foreground",
                   )}
                 >
                   {activeTab === 'new' && (
                     <motion.span
                       layoutId="home-feed-tab-desktop"
                       aria-hidden
                       transition={
                         reduceMotion
                           ? { duration: 0 }
                           : { type: 'spring', stiffness: 420, damping: 32 }
                       }
                       className="pointer-events-none absolute inset-0"
                     >
                       <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                     </motion.span>
                   )}
                   <span className="relative z-10">{renderNewTabLabel()}</span>
                 </TabsTrigger>
                 <TabsTrigger
                   value="top"
                   className={cn(
                     feedTabsTriggerClassName,
                     "py-1.5 text-xs",
                     activeTab === 'top'
                       ? "text-amber-800 dark:text-amber-200"
                       : "text-muted-foreground hover:text-foreground",
                   )}
                 >
                   {activeTab === 'top' && (
                     <motion.span
                       layoutId="home-feed-tab-desktop"
                       aria-hidden
                       transition={
                         reduceMotion
                           ? { duration: 0 }
                           : { type: 'spring', stiffness: 420, damping: 32 }
                       }
                       className="pointer-events-none absolute inset-0"
                     >
                       <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                     </motion.span>
                   )}
                   <span className="relative z-10 flex items-center justify-center">
                     {renderTopTabLabel()}
                   </span>
                 </TabsTrigger>
               </TabsList>
             </LiquidGlassCard>
           </Tabs>

           <AnimatePresence initial={false}>
             {activeTab === "top" && (
               <motion.div
                 key="desktop-top-periods"
                 initial={reduceMotion ? false : { opacity: 0, height: 0, y: -4 }}
                 animate={{ opacity: 1, height: 'auto', y: 0 }}
                 exit={reduceMotion ? { opacity: 0, height: 0 } : { opacity: 0, height: 0, y: -4 }}
                 transition={
                   reduceMotion
                     ? { duration: 0 }
                     : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
                 }
                 className="overflow-hidden"
               >
                 <Tabs value={timePeriod} onValueChange={handleTimePeriodChange}>
                   <LiquidGlassCard className="mx-auto w-full max-w-[420px] rounded-full p-1">
                     <TabsList className="grid h-auto w-full grid-cols-5 bg-transparent p-0">
                        {[
                          { value: '100', label: '100' },
                          { value: '1k', label: '1K' },
                          { value: '5k', label: '5K' },
                          { value: '50k', label: '50K' },
                          { value: 'all', label: 'all' },
                        ].map((tp) => (
                          <TabsTrigger
                            key={tp.value}
                            value={tp.value}
                            className={cn(
                              feedTabsTriggerClassName,
                              "py-1.5 text-[11px] tracking-[0.14em]",
                              timePeriod === tp.value
                                ? "text-amber-800 dark:text-amber-200"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {timePeriod === tp.value && (
                              <motion.span
                                layoutId="home-top-period-desktop"
                                aria-hidden
                                transition={
                                  reduceMotion
                                    ? { duration: 0 }
                                    : { type: 'spring', stiffness: 420, damping: 32 }
                                }
                                className="pointer-events-none absolute inset-0"
                              >
                                <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active block h-full w-full rounded-full" />
                              </motion.span>
                            )}
                            <span className="relative z-10">{tp.label}</span>
                          </TabsTrigger>
                        ))}
                     </TabsList>
                   </LiquidGlassCard>
                 </Tabs>
               </motion.div>
             )}
           </AnimatePresence>
        </div>
      </div>

      <div
        ref={scrollContainerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className={`relative z-30 h-dvh overflow-y-scroll overflow-x-clip pb-16 lg:h-auto lg:min-h-0 lg:flex-1 lg:pb-8 transition-[padding-top] duration-200 ${
          activeTab === "top" ? "pt-24" : "pt-14"
        } lg:pt-0 mb-0 scrollbar-hide`}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab === 'top' ? `top-${timePeriod}` : 'new'}
            initial={
              reduceMotion
                ? false
                : { opacity: 0, x: activeTab === 'top' ? 14 : -14 }
            }
            animate={{ opacity: 1, x: 0 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, x: activeTab === 'top' ? -10 : 10 }
            }
            transition={
              reduceMotion
                ? { duration: 0 }
                : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
            }
          >
            {showLoadingSkeleton ? (
              <LiquidGlassCard interactive={false} className="rounded-none lg:rounded-3xl">
                <div className="divide-y divide-foreground/10 dark:divide-white/10">
                  {Array.from({ length: 9 }).map((_, i) => (
                    <PostSkeleton key={`skel-${i}`} delayMs={i * 100} />
                  ))}
                </div>
              </LiquidGlassCard>
            ) : (
              <>
                {posts?.length > 0 && (
                  <LiquidGlassCard interactive={false} className="rounded-none lg:rounded-3xl">
                    <div className="divide-y divide-foreground/10 dark:divide-white/10">
                      {posts.map((post: HydratedPost) => (
                        <FeedPost
                          key={post.txid}
                          post={post}
                          blockHeight={currentBlockHeight}
                          showDivider={false}
                        />
                      ))}
                    </div>
                  </LiquidGlassCard>
                )}

                {!isLoading && !isFetching && !posts?.length && (
                  <LiquidGlassCard interactive={false} className="mx-4 lg:mx-0 rounded-3xl py-10 text-center">
                     <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                       {activeTab === 'new' && newPostsCount > 0
                         ? "Tap New to show new posts"
                         : activeTab === 'top'
                          ? "No satoshis locked"
                          : "No posts found for this feed"
                       }
                     </div>
                  </LiquidGlassCard>
                )}
              </>
            )}
          </motion.div>
        </AnimatePresence>

        {/* Observer Target and Loaders (kept mounted outside AnimatePresence so IntersectionObserver stays attached) */}
        <div ref={observerTarget} className="h-2 lg:h-6" />

        {isFetchingNextPage && (
          <div className="py-4 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>
      
    </div>
  )
} 