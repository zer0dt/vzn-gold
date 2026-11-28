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

export const MAIN_FEED_PAGE_SIZE = 5
export const PROFILE_FEED_LIMIT = 10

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

  return {
    ...post,
    likes: Array.isArray(post.likes) ? post.likes : [],
    reply_count: replyCount,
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
  createdAt?: string
  hasImage?: boolean
  app?: string | null
}): HydratedPost {
  return normalizePostRow({
    txid: params.txid,
    content: params.content,
    user_id: params.userId,
    wallet_address: null,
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
  return {
    ...post,
    likes: [like, ...existing],
  }
}

export function syncLikeAcrossPostCaches(
  queryClient: QueryClient,
  postTxid: string,
  like: HydratedLike
) {
  queryClient.setQueriesData<InfiniteData<MainFeedPage, number>>(
    { queryKey: ['posts'] },
    (oldData) => {
      if (!oldData) return oldData
      return {
        ...oldData,
        pages: oldData.pages.map((page) => ({
          ...page,
          data: page.data.map((post) => appendLikeToPost(post, postTxid, like)),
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
          data: page.data.map((post) => appendLikeToPost(post, postTxid, like)),
        })),
      }
    }
  )

  queryClient.setQueryData<HydratedPost | null>(
    singlePostQueryKeys.byTxid(postTxid),
    (oldData) => (oldData ? appendLikeToPost(oldData, postTxid, like) : oldData)
  )

  queryClient.invalidateQueries({ queryKey: ['lock-likes', postTxid] })
}

export function timeCutoffMs(timePeriod: MainFeedTimePeriod): number {
  const now = Date.now()
  const filters: Record<MainFeedTimePeriod, number> = {
    '24h': now - 24 * 60 * 60 * 1000,
    week: now - 7 * 24 * 60 * 60 * 1000,
    month: now - 30 * 24 * 60 * 60 * 1000,
    year: now - 365 * 24 * 60 * 60 * 1000,
    all: 0,
  }
  return filters[timePeriod]
}

export type { MainFeedType, MainFeedTimePeriod, ProfileFeedType }
