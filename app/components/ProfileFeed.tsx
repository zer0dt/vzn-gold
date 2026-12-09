'use client'

import { useEffect, useState, useRef, useCallback } from 'react'
import { Loader2 } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Tabs, TabsList, TabsTrigger } from "@/app/components/ui/tabs"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { Post } from './Post/index'
import { PostSkeleton } from './PostSkeleton'
import { useSearchParams } from 'next/navigation'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import { useOverlayNewPosts } from '@/app/hooks/useOverlayNewPosts'
import { profileQueryKeys } from '@/app/lib/query-keys'
import {
  PROFILE_FEED_LIMIT,
  patchLockSummariesAcrossPostCaches,
  type HydratedPost,
  type LockLikeSummary,
  type ProfileFeedPage,
} from '@/app/lib/posts'

type FeedType = "new" | "top" | "liked"

type ProfileFeedProps = {
  profile: {
    user_id: string
    created_at: string
    updated_at: string
    username: string | null
    avatar_url: string | null
    cover_url: string | null
    bap_id?: string | null
    owner_address?: string | null
  }
}

function stampPageProfile(
  posts: HydratedPost[],
  profile: ProfileFeedProps['profile']
): HydratedPost[] {
  return posts.map((post) => {
    const next = {
      ...(post.profile ?? {}),
      user_id: post.user_id || profile.user_id || post.profile?.user_id || '',
      username: profile.username || post.profile?.username || null,
      avatar_url: profile.avatar_url || post.profile?.avatar_url || null,
      cover_url: profile.cover_url || post.profile?.cover_url || null,
      bap_id: profile.bap_id || post.profile?.bap_id || null,
      created_at: post.profile?.created_at || profile.created_at,
      updated_at: post.profile?.updated_at || profile.updated_at,
    }
    return { ...post, profile: next, profiles: next }
  })
}

async function fetchBapOverlayPage(
  bapId: string,
  tab: FeedType,
  offset: number,
  blockHeight: number
): Promise<ProfileFeedPage> {
  const search = new URLSearchParams({
    bapId,
    tab,
    offset: String(offset),
    limit: String(PROFILE_FEED_LIMIT),
    blockHeight: String(blockHeight),
  })
  const response = await fetch(`/api/overlay/feed/profile?${search}`, {
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`BAP profile feed failed (${response.status})`)
  }
  const payload = (await response.json()) as {
    posts?: HydratedPost[]
    nextOffset?: number | null
  }
  return {
    data: payload.posts ?? [],
    nextPage: payload.nextOffset ?? null,
  }
}

async function loadProfileFeedPage(params: {
  profile: ProfileFeedProps['profile']
  tab: FeedType
  blockHeight: number
  pageParam: number
}): Promise<ProfileFeedPage> {
  const { profile, tab, blockHeight, pageParam } = params
  if (!profile.bap_id) {
    return { data: [], nextPage: null }
  }
  const overlay = await fetchBapOverlayPage(
    profile.bap_id,
    tab,
    pageParam,
    blockHeight
  )
  return {
    data: stampPageProfile(overlay.data, profile),
    nextPage: overlay.nextPage,
  }
}

export function ProfileFeed({ profile }: ProfileFeedProps) {
  const searchParams = useSearchParams()
  const observerTarget = useRef<HTMLDivElement | null>(null)
  const [activeTab, setActiveTab] = useState<FeedType>("new")
  const reduceMotion = useReducedMotion()
  const [hasNewPosts, setHasNewPosts] = useState(false)
  const [isShowingNewPosts, setIsShowingNewPosts] = useState(false)
  const showMarketplace = searchParams.get('trade') === 'true'
  const { blockHeight } = useBlockHeightContext()
  const currentBlockHeight = blockHeight || 0
  const queryClient = useQueryClient()
  const [tradeMode, setTradeMode] = useState<'buy' | 'sell'>('buy')
  const [tradeAmount, setTradeAmount] = useState<string>("10")
  const [selectedPrice, setSelectedPrice] = useState<number | null>(null)
  const feedId = profile.bap_id || profile.user_id
  const profilePostsQueryKey = profileQueryKeys.byTab(activeTab, feedId)

  const buyOrders = [
    { price: 4000, amount: 2 },
    { price: 3800, amount: 3 },
    { price: 3600, amount: 4 }
  ]

  const sellOrders = [
    { price: 4400, amount: 1 },
    { price: 4600, amount: 2 },
    { price: 4800, amount: 3 }
  ]

  useEffect(() => {
    if (showMarketplace && sellOrders.length > 0) {
      const lowestSellOrder = sellOrders[0]
      setTradeAmount((lowestSellOrder.amount * 1000).toString())
      setSelectedPrice(lowestSellOrder.price)
      setTradeMode('buy')
    }
  }, [showMarketplace])

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    status
  } = useInfiniteQuery({
    queryKey: profilePostsQueryKey,
    queryFn: ({ pageParam = 0 }) =>
      loadProfileFeedPage({
        profile,
        tab: activeTab,
        blockHeight: currentBlockHeight,
        pageParam: pageParam as number,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextPage,
    enabled:
      Boolean(profile.bap_id) &&
      (activeTab === 'new' || currentBlockHeight > 0),
  })

  const posts = data?.pages.flatMap(page => page.data) ?? []

  const previousBlockHeightRef = useRef(currentBlockHeight)

  useEffect(() => {
    if (!feedId || currentBlockHeight <= 0) {
      return
    }
    if (previousBlockHeightRef.current === 0) {
      previousBlockHeightRef.current = currentBlockHeight
      return
    }
    if (currentBlockHeight === previousBlockHeightRef.current) {
      return
    }

    queryClient.invalidateQueries({
      queryKey: profileQueryKeys.top(feedId),
      exact: true,
      refetchType: 'active',
    })
    queryClient.invalidateQueries({
      queryKey: profileQueryKeys.liked(feedId),
      exact: true,
      refetchType: 'active',
    })

    previousBlockHeightRef.current = currentBlockHeight
  }, [currentBlockHeight, feedId, queryClient])

  useEffect(() => {
    if (!observerTarget.current) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage()
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px 600px 0px' }
    )

    observer.observe(observerTarget.current)
    return () => observer.disconnect()
  }, [observerTarget, hasNextPage, isFetchingNextPage, fetchNextPage])

  const knownProfileTxids = posts.map((post) => post.txid).filter(Boolean)

  const handleOverlayNewPostTxid = useCallback(() => {
    setHasNewPosts(true)
  }, [])

  useOverlayNewPosts({
    enabled: Boolean(profile.bap_id),
    ready: Boolean(profile.bap_id),
    knownTxids: knownProfileTxids,
    onNewPostTxid: handleOverlayNewPostTxid,
  })

  const mountedProfileTxidsRef = useRef<string[]>([])
  mountedProfileTxidsRef.current = knownProfileTxids
  const mintSummarySeqRef = useRef(0)

  const handleNewMint = useCallback(() => {
    const txids = mountedProfileTxidsRef.current.slice(0, 100)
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

    if (feedId) {
      void queryClient.invalidateQueries({
        queryKey: profileQueryKeys.top(feedId),
        exact: true,
        refetchType: 'active',
      })
      void queryClient.invalidateQueries({
        queryKey: profileQueryKeys.liked(feedId),
        exact: true,
        refetchType: 'active',
      })
    }
  }, [feedId, queryClient, currentBlockHeight])

  useMinterStream({ enabled: Boolean(profile.bap_id), onMint: handleNewMint })

  const showNewPosts = async () => {
    if (isShowingNewPosts) return
    setIsShowingNewPosts(true)
    setHasNewPosts(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
    try {
      await queryClient.refetchQueries({
        queryKey: profileQueryKeys.new(feedId),
        exact: true,
      })
    } catch (error) {
      console.error("Error refetching user posts:", error)
    } finally {
      setIsShowingNewPosts(false)
    }
  }

  const handleNewTabClick = () => {
    if (activeTab === 'new' && hasNewPosts) {
      void showNewPosts()
    }
  }

  const handleOrderClick = (price: number, amount: number, orderType: 'buy' | 'sell') => {
    const actualAmount = amount * 1000
    setTradeAmount(actualAmount.toString())
    setSelectedPrice(price)
    setTradeMode(orderType === 'buy' ? 'sell' : 'buy')
  }

  return (
    <div className="font-sans pb-24 lg:pb-0">
      {/* Conditional rendering based on showMarketplace */}
      {showMarketplace ? (
        <div className="bg-background rounded-lg shadow-sm border border-border/40 overflow-hidden mt-4">
          <div className="border-b border-border/40 p-4 flex justify-between items-center">
            <h2 className="text-lg font-semibold">
              <span className="font-mono text-primary">${profile.username || 'user'}</span> / sats
            </h2>
            <div className="flex items-center space-x-2">
              <span className="text-sm px-3 py-1 rounded-full bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 font-medium">
                +5.2%
              </span>
            </div>
          </div>
          
          <div className="p-6">
            {/* Token stats cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
              <div className="bg-background rounded-lg border border-border/40 p-3 shadow-sm">
                <div className="text-xs text-muted-foreground mb-1">Current Price</div>
                <div className="text-xl font-semibold">4.2K sats</div>
              </div>
              <div className="bg-background rounded-lg border border-border/40 p-3 shadow-sm">
                <div className="text-xs text-muted-foreground mb-1">Market Cap</div>
                <div className="text-xl font-semibold">4.2M sats</div>
              </div>
              <div className="bg-background rounded-lg border border-border/40 p-3 shadow-sm">
                <div className="text-xs text-muted-foreground mb-1">Holders</div>
                <div className="text-xl font-semibold">24</div>
              </div>
              <div className="bg-background rounded-lg border border-border/40 p-3 shadow-sm">
                <div className="text-xs text-muted-foreground mb-1">Supply</div>
                <div className="text-xl font-semibold">1,000</div>
              </div>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Trading options */}
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-medium">Trading</h3>
                  <span className="text-xs text-muted-foreground">24h Volume: 120K sats</span>
                </div>
                
                {/* User balance card */}
                <div className="bg-background rounded-lg border border-border/40 p-3 shadow-sm mb-3">
                  <div className="flex justify-between items-center">
                    <div>
                      <div className="text-xs text-muted-foreground">Your Balance</div>
                      <div className="text-lg font-semibold mt-0.5">1.2M sats</div>
                    </div>
                    <button className="text-xs bg-primary/10 text-primary hover:bg-primary/20 px-2.5 py-1 rounded-full transition-colors">
                      Deposit
                    </button>
                  </div>
                </div>
                
                <div className="bg-background rounded-lg border border-border/40 p-4 shadow-sm">
                  <div className="flex mb-4 p-1 bg-muted/40 rounded-lg">
                    <button 
                      className={`flex-1 py-2 px-4 rounded-md font-medium text-sm transition-all duration-200 flex items-center justify-center ${
                        tradeMode === 'buy' 
                          ? 'bg-primary text-primary-foreground shadow-sm' 
                          : 'text-muted-foreground hover:bg-muted/60'
                      }`}
                      onClick={() => setTradeMode('buy')}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M3.293 9.707a1 1 0 010-1.414l6-6a1 1 0 011.414 0l6 6a1 1 0 01-1.414 1.414L11 5.414V17a1 1 0 11-2 0V5.414L4.707 9.707a1 1 0 01-1.414 0z" clipRule="evenodd" />
                      </svg>
                      Buy
                    </button>
                    <button 
                      className={`flex-1 py-2 px-4 rounded-md font-medium text-sm transition-all duration-200 flex items-center justify-center ${
                        tradeMode === 'sell' 
                          ? 'bg-primary text-primary-foreground shadow-sm' 
                          : 'text-muted-foreground hover:bg-muted/60'
                      }`}
                      onClick={() => setTradeMode('sell')}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M16.707 10.293a1 1 0 010 1.414l-6 6a1 1 0 01-1.414 0l-6-6a1 1 0 111.414-1.414L9 14.586V3a1 1 0 012 0v11.586l4.293-4.293a1 1 0 011.414 0z" clipRule="evenodd" />
                      </svg>
                      Sell
                    </button>
                  </div>
                  
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Amount (tokens)</span>
                      <div className="relative w-2/3">
                        <input 
                          type="number" 
                          className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-base shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" 
                          placeholder="0.00"
                          value={tradeAmount}
                          onChange={(e) => setTradeAmount(e.target.value)}
                        />
                        <div className="absolute inset-y-0 right-0 flex items-center pr-3 pointer-events-none text-xs text-muted-foreground">
                          ${profile.username || 'user'}
                        </div>
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Price per token</span>
                      <div className="text-sm font-medium font-mono">
                        {selectedPrice ? `${selectedPrice.toLocaleString()} sats` : "Market price"}
                      </div>
                    </div>
                    
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">Total Cost</span>
                      <div className="text-sm font-medium">
                        {selectedPrice && tradeAmount 
                          ? `${(parseInt(tradeAmount) * selectedPrice).toLocaleString()} sats` 
                          : "42,000 sats"}
                      </div>
                    </div>
                    
                    <button className={`w-full py-2.5 rounded-md font-medium mt-2 transition-colors shadow-sm hover:shadow flex items-center justify-center ${
                      tradeMode === 'buy'
                        ? 'bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white'
                        : 'bg-gradient-to-r from-red-500 to-rose-600 hover:from-red-600 hover:to-rose-700 text-white'
                    }`}>
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-1.5" viewBox="0 0 20 20" fill="currentColor">
                        {tradeMode === 'buy' ? (
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm1-11a1 1 0 10-2 0v2H7a1 1 0 100 2h2v2a1 1 0 102 0v-2h2a1 1 0 100-2h-2V7z" clipRule="evenodd" />
                        ) : (
                          <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM7 9a1 1 0 000 2h6a1 1 0 100-2H7z" clipRule="evenodd" />
                        )}
                      </svg>
                      {tradeMode === 'buy' ? `Buy $${profile.username || 'user'}` : `Sell $${profile.username || 'user'}`}
                    </button>
                  </div>
                </div>
              </div>
              
              {/* Order book */}
              <div className="space-y-4">
                <h3 className="text-sm font-medium">Order Book</h3>
                
                <div className="bg-background rounded-lg border border-border/40 p-4 shadow-sm">
                  {/* Buy orders */}
                  <div className="space-y-1 mb-4">
                    <div className="flex justify-between text-xs text-muted-foreground pb-2 border-b border-border/40">
                      <span>Buy Orders</span>
                      <span>Amount</span>
                    </div>
                    {buyOrders.map((order, i) => (
                      <div 
                        key={`buy-${i}`} 
                        className="flex justify-between text-sm py-1.5 hover:bg-muted/30 rounded px-1.5 cursor-pointer transition-colors"
                        onClick={() => handleOrderClick(order.price, order.amount, 'buy')}
                      >
                        <span className="text-green-600 dark:text-green-500 font-mono">{order.price.toLocaleString()} sats</span>
                        <span className="font-medium">{order.amount}K</span>
                      </div>
                    ))}
                  </div>
                  
                  {/* Current price indicator */}
                  <div className="flex justify-between items-center py-2 px-2 my-2 bg-muted/30 rounded-md text-sm border-l-4 border-primary">
                    <span className="text-muted-foreground">Current Price</span>
                    <span className="font-medium font-mono">4,200 sats</span>
                  </div>
                  
                  {/* Sell orders */}
                  <div className="space-y-1 mt-4">
                    <div className="flex justify-between text-xs text-muted-foreground pb-2 border-b border-border/40">
                      <span>Sell Orders</span>
                      <span>Amount</span>
                    </div>
                    {sellOrders.map((order, i) => (
                      <div 
                        key={`sell-${i}`} 
                        className="flex justify-between text-sm py-1.5 hover:bg-muted/30 rounded px-1.5 cursor-pointer transition-colors"
                        onClick={() => handleOrderClick(order.price, order.amount, 'sell')}
                      >
                        <span className="text-red-600 dark:text-red-500 font-mono">{order.price.toLocaleString()} sats</span>
                        <span className="font-medium">{order.amount}K</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Floating Liquid Glass Tabs */}
          <div className="py-3 px-3 sm:px-4">
            <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as FeedType)}>
              <LiquidGlassCard className="mx-auto w-full max-w-[420px] rounded-full p-1">
                <TabsList className="grid h-auto w-full grid-cols-2 bg-transparent p-0">
                  <TabsTrigger
                    value="new"
                    onClick={handleNewTabClick}
                    className={`relative rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] transition-colors duration-200 ease-out focus-visible:ring-amber-400/45 data-[state=active]:bg-transparent data-[state=active]:shadow-none ${
                      activeTab === 'new'
                        ? 'text-amber-800 dark:text-amber-200'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {activeTab === 'new' && (
                      <motion.span
                        layoutId="profile-feed-tab-indicator"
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
                      {isShowingNewPosts ? (
                        <Loader2 className="h-4 w-4 animate-spin mx-auto" />
                      ) : (
                        "New"
                      )}
                    </span>
                    {!isShowingNewPosts && hasNewPosts && (
                      <span
                        title="Show new posts"
                        className="absolute top-1 right-1 z-10 h-2.5 w-2.5 rounded-full bg-amber-400 animate-pulse shadow-[0_0_10px_2px_rgba(245,158,11,0.5)]"
                        aria-label="Show new posts"
                      />
                    )}
                  </TabsTrigger>
                  <TabsTrigger
                    value="top"
                    className={`relative rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] transition-colors duration-200 ease-out focus-visible:ring-amber-400/45 data-[state=active]:bg-transparent data-[state=active]:shadow-none ${
                      activeTab === 'top'
                        ? 'text-amber-800 dark:text-amber-200'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {activeTab === 'top' && (
                      <motion.span
                        layoutId="profile-feed-tab-indicator"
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
                    <span className="relative z-10">Top</span>
                  </TabsTrigger>
                </TabsList>
              </LiquidGlassCard>
            </Tabs>
          </div>

          {/* Liquid Glass Feed Card (hugs content so short lists have no trailing white space) */}
          <div className="pb-8 overflow-x-clip">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={activeTab}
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
                {/* === Conditional Rendering Logic using status === */}
                {status === 'pending' ? (
                  // 1. Initial Load: Show staggered post skeletons when status is 'pending'
                  <LiquidGlassCard interactive={false} className="rounded-3xl">
                    <div className="divide-y divide-foreground/10 dark:divide-white/10">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <PostSkeleton key={i} delayMs={i * 100} />
                      ))}
                    </div>
                  </LiquidGlassCard>
                ) : status === 'error' ? (
                  // 2. Error State: Show an error message
                  <LiquidGlassCard interactive={false} className="rounded-3xl py-8 text-center">
                    <div className="text-sm text-destructive">
                      Error loading posts. Please try again later.
                    </div>
                  </LiquidGlassCard>
                ) : posts?.length === 0 ? (
                  // 3. Empty State: Show message only if status is 'success' and no posts
                  <LiquidGlassCard interactive={false} className="rounded-3xl py-10 text-center">
                    <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                      {activeTab === "new" ? "No posts yet" : "No satoshis locked"}
                    </div>
                  </LiquidGlassCard>
                ) : (
                  // 4. Posts Exist: Show posts (status === 'success' and posts.length > 0)
                  <LiquidGlassCard interactive={false} className="rounded-3xl">
                    <div className="divide-y divide-foreground/10 dark:divide-white/10">
                      {posts?.map((post: HydratedPost) => (
                        <Post
                          key={post.txid}
                          post={post}
                          blockHeight={currentBlockHeight}
                          showDivider={false}
                        />
                      ))}
                    </div>
                  </LiquidGlassCard>
                )}
              </motion.div>
            </AnimatePresence>

            <div ref={observerTarget} className="h-4" />

            {isFetchingNextPage && (
              <div className="py-3 flex justify-center">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400" />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
} 