import type { InfiniteData, QueryClient } from '@tanstack/react-query'

import type { Like, Post, Profile } from '@/types'
import type {
  MainFeedType,
  MainFeedTimePeriod,
  ProfileFeedType,
} from '@/app/lib/query-keys'
import { singlePostQueryKeys } from '@/app/lib/query-keys'
import { shortenAddress } from '@/app/lib/overlay/address'
import { buildFallbackProfile } from '@/app/lib/profile'

export type HydratedPost = Post & {
  profile?: Profile | null
  hasImage?: boolean
  likes?: Array<Like & { liker_profile?: Profile | null }>
}

export type ProfileFeedPage = {
  data: HydratedPost[]
  nextPage: number | null
}

export type MainFeedPage = {
  data: HydratedPost[]
  nextPage: number | null
}

export const MAIN_FEED_PAGE_SIZE = 10
export const PROFILE_FEED_LIMIT = 10

export type LockLikeSummary = {
  totalSats: number
  count: number
}

type RecentLocalLockFloor = {
  minTotalSats: number
  minCount: number
  txids: Set<string>
  updatedAt: number
}

const RECENT_LOCAL_LOCK_TTL_MS = 30_000
const recentLocalLocks = new Map<string, RecentLocalLockFloor>()

function getActiveLocalLockFloor(postTxid: string): RecentLocalLockFloor | null {
  const key = postTxid.trim().toLowerCase()
  const entry = recentLocalLocks.get(key)
  if (!entry) return null
  if (Date.now() - entry.updatedAt > RECENT_LOCAL_LOCK_TTL_MS) {
    recentLocalLocks.delete(key)
    return null
  }
  return entry
}

function recordLocalLockFloor(
  postTxid: string,
  likeTxid: string | undefined,
  addedSats: number,
  observedTotalSats?: number,
  observedCount?: number
) {
  const key = postTxid.trim().toLowerCase()
  const existing = getActiveLocalLockFloor(key)
  const txids = existing ? existing.txids : new Set<string>()
  const normalizedLikeTxid = likeTxid?.trim().toLowerCase()
  const isNewTx = Boolean(normalizedLikeTxid && !txids.has(normalizedLikeTxid))
  if (normalizedLikeTxid) {
    txids.add(normalizedLikeTxid)
  }

  const fallbackTotal = (existing?.minTotalSats ?? 0) + (isNewTx || !normalizedLikeTxid ? addedSats : 0)
  const fallbackCount = (existing?.minCount ?? 0) + (isNewTx || !normalizedLikeTxid ? 1 : 0)

  const minTotalSats = Math.max(
    existing?.minTotalSats ?? 0,
    fallbackTotal,
    typeof observedTotalSats === 'number' && Number.isFinite(observedTotalSats)
      ? observedTotalSats
      : 0
  )
  const minCount = Math.max(
    existing?.minCount ?? 0,
    fallbackCount,
    typeof observedCount === 'number' && Number.isFinite(observedCount)
      ? observedCount
      : 0
  )

  recentLocalLocks.set(key, {
    minTotalSats,
    minCount,
    txids,
    updatedAt: Date.now(),
  })
}

export function areAllRecentLocalLikesPresent(
  postTxid: string,
  likes: ReadonlyArray<{ txid?: string | null }>
): boolean {
  const floor = getActiveLocalLockFloor(postTxid)
  if (!floor || floor.txids.size === 0) return true
  const present = new Set<string>()
  for (const row of likes) {
    if (typeof row.txid === 'string' && row.txid.trim()) {
      present.add(row.txid.trim().toLowerCase())
    }
  }
  for (const txid of floor.txids) {
    if (!present.has(txid)) return false
  }
  return true
}

export function normalizePostRow(post: Record<string, any>): HydratedPost {
  const authorAddress =
    (typeof post.author_address === 'string' && post.author_address) ||
    (typeof post.wallet_address === 'string' && post.wallet_address) ||
    null
  const joinedProfile = post.profile ?? post.profiles ?? null
  const profile =
    joinedProfile?.username || joinedProfile?.bap_id
      ? joinedProfile
      : buildFallbackProfile(
          post.user_id,
          authorAddress ? shortenAddress(authorAddress) : 'Anon'
        )
  const replyCount =
    Array.isArray(post.replies) && post.replies[0]?.count != null
      ? post.replies[0].count
      : post.reply_count ?? 0

  const rawLockedSats =
    typeof post.locked_sats === 'number' && Number.isFinite(post.locked_sats)
      ? post.locked_sats
      : undefined
  const rawLockCount =
    typeof post.lock_count === 'number' && Number.isFinite(post.lock_count)
      ? post.lock_count
      : undefined
  const localFloor =
    typeof window !== 'undefined' && typeof post.txid === 'string'
      ? getActiveLocalLockFloor(post.txid)
      : null
  const lockedSats =
    rawLockedSats !== undefined && localFloor
      ? Math.max(rawLockedSats, localFloor.minTotalSats)
      : rawLockedSats
  const lockCount =
    rawLockCount !== undefined && localFloor
      ? Math.max(rawLockCount, localFloor.minCount)
      : rawLockCount

  return {
    ...post,
    likes: Array.isArray(post.likes) ? post.likes : [],
    reply_count: replyCount,
    ...(lockedSats !== undefined ? { locked_sats: lockedSats } : {}),
    ...(lockCount !== undefined ? { lock_count: lockCount } : {}),
    profile,
    profiles: profile,
    hasImage: Boolean(post.hasImage ?? post.has_image),
    has_image: Boolean(post.has_image ?? post.hasImage),
    author_address: authorAddress,
    wallet_address: post.wallet_address ?? authorAddress,
    app: typeof post.app === 'string' && post.app ? post.app : null,
  } as HydratedPost
}

export function createOptimisticPost(params: {
  txid: string
  content: string
  userId: string
  profile: Profile
  authorAddress?: string | null
  createdAt?: string
  hasImage?: boolean
  app?: string | null
}): HydratedPost {
  const address = params.authorAddress?.trim() || null
  return normalizePostRow({
    txid: params.txid,
    content: params.content,
    user_id: params.userId,
    author_address: address,
    wallet_address: address,
    block_height: 0,
    has_image: params.hasImage ?? false,
    created_at: params.createdAt ?? new Date().toISOString(),
    likes: [],
    replies: [{ count: 0 }],
    profile: params.profile,
    app: params.app ?? null,
  })
}

export function prependPostToInfiniteData(
  oldData: InfiniteData<MainFeedPage, number> | undefined,
  post: HydratedPost
): InfiniteData<MainFeedPage, number> {
  if (!oldData) {
    return {
      pages: [{ data: [post], nextPage: null }],
      pageParams: [0],
    }
  }

  const updatedPages = [...oldData.pages]
  if (updatedPages.length > 0) {
    const first = updatedPages[0]
    updatedPages[0] = {
      ...first,
      data: [post, ...first.data],
    }
  } else {
    updatedPages.unshift({ data: [post], nextPage: null })
  }

  return {
    ...oldData,
    pages: updatedPages,
  }
}

export function incrementReplyCountInInfiniteData(
  oldData: InfiniteData<MainFeedPage, number> | undefined,
  postTxid: string,
  delta = 1
): InfiniteData<MainFeedPage, number> | undefined {
  if (!oldData) return undefined

  return {
    ...oldData,
    pages: oldData.pages.map((page) => ({
      ...page,
      data: page.data.map((post) =>
        post.txid === postTxid
          ? { ...post, reply_count: (post.reply_count ?? 0) + delta }
          : post
      ),
    })),
  }
}

export function incrementReplyCountInProfileFeedData(
  oldData: InfiniteData<ProfileFeedPage, number> | undefined,
  postTxid: string,
  delta = 1
): InfiniteData<ProfileFeedPage, number> | undefined {
  if (!oldData) return undefined

  return {
    ...oldData,
    pages: oldData.pages.map((page) => ({
      ...page,
      data: Array.isArray(page.data)
        ? page.data.map((post) =>
            post.txid === postTxid
              ? {
                  ...post,
                  reply_count: Math.max(0, (post.reply_count ?? 0) + delta),
                }
              : post
          )
        : page.data,
    })),
  }
}

export function incrementReplyCountInPostData(
  oldData: HydratedPost | null | undefined,
  postTxid: string,
  delta = 1
): HydratedPost | null | undefined {
  if (!oldData || oldData.txid !== postTxid) return oldData

  return {
    ...oldData,
    reply_count: Math.max(0, (oldData.reply_count ?? 0) + delta),
  }
}

export function syncReplyCountAcrossPostCaches(
  queryClient: QueryClient,
  postTxid: string,
  delta = 1
) {
  queryClient.setQueriesData<InfiniteData<MainFeedPage, number>>(
    { queryKey: ['posts'] },
    (oldData) => incrementReplyCountInInfiniteData(oldData, postTxid, delta)
  )

  queryClient.setQueriesData<InfiniteData<ProfileFeedPage, number>>(
    { queryKey: ['user-posts'] },
    (oldData) => incrementReplyCountInProfileFeedData(oldData, postTxid, delta)
  )

  queryClient.setQueryData<HydratedPost | null>(
    singlePostQueryKeys.byTxid(postTxid),
    (oldData) => incrementReplyCountInPostData(oldData, postTxid, delta)
  )
}

type HydratedLike = NonNullable<HydratedPost['likes']>[number]

function appendLikeToPost(
  post: HydratedPost,
  postTxid: string,
  like: HydratedLike
): HydratedPost {
  if (post.txid !== postTxid) return post
  const existing = post.likes ?? []
  if (existing.some((row) => row.txid === like.txid)) return post
  const addedSats =
    typeof like.sats_amount === 'number' && Number.isFinite(like.sats_amount)
      ? like.sats_amount
      : 0
  return {
    ...post,
    likes: [like, ...existing],
    locked_sats:
      typeof post.locked_sats === 'number'
        ? post.locked_sats + addedSats
        : post.locked_sats,
    lock_count:
      typeof post.lock_count === 'number' ? post.lock_count + 1 : post.lock_count,
  }
}

export function syncLikeAcrossPostCaches(
  queryClient: QueryClient,
  postTxid: string,
  like: HydratedLike
) {
  const addedSats =
    typeof like.sats_amount === 'number' && Number.isFinite(like.sats_amount)
      ? like.sats_amount
      : 0
  let observedTotalSats: number | undefined
  let observedCount: number | undefined

  const applyLike = (post: HydratedPost): HydratedPost => {
    const next = appendLikeToPost(post, postTxid, like)
    if (next.txid === postTxid) {
      if (typeof next.locked_sats === 'number' && Number.isFinite(next.locked_sats)) {
        observedTotalSats = Math.max(observedTotalSats ?? 0, next.locked_sats)
      }
      if (typeof next.lock_count === 'number' && Number.isFinite(next.lock_count)) {
        observedCount = Math.max(observedCount ?? 0, next.lock_count)
      }
    }
    return next
  }

  queryClient.setQueriesData<InfiniteData<MainFeedPage, number>>(
    { queryKey: ['posts'] },
    (oldData) => {
      if (!oldData) return oldData
      return {
        ...oldData,
        pages: oldData.pages.map((page) => ({
          ...page,
          data: page.data.map(applyLike),
        })),
      }
    }
  )

  queryClient.setQueriesData<InfiniteData<ProfileFeedPage, number>>(
    { queryKey: ['user-posts'] },
    (oldData) => {
      if (!oldData) return oldData
      return {
        ...oldData,
        pages: oldData.pages.map((page) => ({
          ...page,
          data: page.data.map(applyLike),
        })),
      }
    }
  )

  queryClient.setQueryData<HydratedPost | null>(
    singlePostQueryKeys.byTxid(postTxid),
    (oldData) => (oldData ? applyLike(oldData) : oldData)
  )

  recordLocalLockFloor(
    postTxid,
    typeof like.txid === 'string' ? like.txid : undefined,
    addedSats,
    observedTotalSats,
    observedCount
  )
}

/**
 * Patch server-fetched active lock summaries into cached feeds in place and return
 * the subset of post txids whose totals actually changed (so only affected detail
 * popovers need to refresh).
 */
export function patchLockSummariesAcrossPostCaches(
  queryClient: QueryClient,
  summariesByPost: Record<string, LockLikeSummary>
): string[] {
  const changedTxids = new Set<string>()

  const applySummary = (post: HydratedPost): HydratedPost => {
    const summary = summariesByPost[post.txid.toLowerCase()]
    if (!summary) return post
    const floor = getActiveLocalLockFloor(post.txid)
    const nextTotalSats = floor
      ? Math.max(summary.totalSats, floor.minTotalSats)
      : summary.totalSats
    const nextCount = floor
      ? Math.max(summary.count, floor.minCount)
      : summary.count
    if (floor && (nextTotalSats > floor.minTotalSats || nextCount > floor.minCount)) {
      floor.minTotalSats = nextTotalSats
      floor.minCount = nextCount
      floor.updatedAt = Date.now()
    }
    if (post.locked_sats === nextTotalSats && post.lock_count === nextCount) {
      return post
    }
    changedTxids.add(post.txid)
    return {
      ...post,
      locked_sats: nextTotalSats,
      lock_count: nextCount,
    }
  }

  queryClient.setQueriesData<InfiniteData<MainFeedPage, number>>(
    { queryKey: ['posts'] },
    (oldData) => {
      if (!oldData) return oldData
      let mutated = false
      const pages = oldData.pages.map((page) => {
        let pageMutated = false
        const data = page.data.map((post) => {
          const next = applySummary(post)
          if (next !== post) pageMutated = true
          return next
        })
        if (!pageMutated) return page
        mutated = true
        return { ...page, data }
      })
      return mutated ? { ...oldData, pages } : oldData
    }
  )

  queryClient.setQueriesData<InfiniteData<ProfileFeedPage, number>>(
    { queryKey: ['user-posts'] },
    (oldData) => {
      if (!oldData) return oldData
      let mutated = false
      const pages = oldData.pages.map((page) => {
        let pageMutated = false
        const data = page.data.map((post) => {
          const next = applySummary(post)
          if (next !== post) pageMutated = true
          return next
        })
        if (!pageMutated) return page
        mutated = true
        return { ...page, data }
      })
      return mutated ? { ...oldData, pages } : oldData
    }
  )

  for (const txid of Object.keys(summariesByPost)) {
    queryClient.setQueryData<HydratedPost | null>(
      singlePostQueryKeys.byTxid(txid),
      (oldData) => (oldData ? applySummary(oldData) : oldData)
    )
  }

  return [...changedTxids]
}

export function timeWindowBlocks(timePeriod: MainFeedTimePeriod): number {
  const windows: Record<MainFeedTimePeriod, number> = {
    '100': 100,
    '1k': 1_000,
    '5k': 5_000,
    '50k': 50_000,
    all: 0,
  }
  return windows[timePeriod]
}

export type { MainFeedType, MainFeedTimePeriod, ProfileFeedType }
