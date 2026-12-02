import {
  resolveOverlayPostAuthors,
  withIndexedBapIdentity,
  type BapAuthor,
} from '@/app/lib/bap/identity'
import { shortenAddress } from '@/app/lib/overlay/address'
import {
  fetchOverlayPostsByTxids,
  overlayTimestampToIso,
  rememberConfirmedPostHeight,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
  resolveUnconfirmedPostHeights,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import {
  loadActiveLockSummariesForPosts,
  type OverlayPostLockSummary,
} from '@/app/lib/overlay/lock-likes'
import { normalizePostRow, type HydratedPost } from '@/app/lib/posts'
import { buildFallbackProfile } from '@/app/lib/profile'
import type { Profile } from '@/types'

export function overlayPostToHydrated(
  post: OverlayFeedPost,
  author: BapAuthor | null,
  createdAt: string,
  lockSummary?: OverlayPostLockSummary
): HydratedPost {
  return normalizePostRow({
    txid: post.txid,
    content: post.content,
    has_image: post.hasImage,
    created_at: createdAt,
    user_id: null,
    wallet_address: post.address || null,
    author_address: post.address || null,
    app: post.app,
    block_height: typeof post.height === 'number' ? post.height : null,
    profile: {
      user_id: '',
      username: author?.username ?? null,
      avatar_url: author?.avatar_url ?? null,
      cover_url: author?.cover_url ?? null,
      bap_id: author?.bap_id ?? null,
      created_at: createdAt,
      updated_at: createdAt,
    },
    likes: [],
    ...(lockSummary
      ? {
          locked_sats: lockSummary.totalSats,
          lock_count: lockSummary.count,
        }
      : {}),
    reply_count: post.replyCount,
  })
}

export async function applyBapAuthorToPost(post: HydratedPost): Promise<HydratedPost> {
  if (post.profile?.bap_id) {
    const indexed = await withIndexedBapIdentity(post.profile)
    return { ...post, profile: indexed, profiles: indexed }
  }

  const address = post.author_address || post.wallet_address
  if (!address) return post

  const authors = await resolveOverlayPostAuthors([
    { address, app: post.app },
  ])
  const author = authors.get(address)
  if (!author) return post

  const base = post.profile ?? buildFallbackProfile(post.user_id, shortenAddress(address))
  const profile: Profile = {
    ...base,
    username: author.username ?? null,
    avatar_url: author.avatar_url ?? base.avatar_url,
    cover_url: author.cover_url ?? base.cover_url,
    bap_id: author.bap_id,
  }
  return { ...post, profile, profiles: profile }
}

/**
 * Sort overlay posts newest-first after unconfirmed heights have been resolved:
 * truly unconfirmed (`height <= 0`) posts stay on top, followed by confirmed posts
 * ordered by descending block height and timestamp.
 */
export function sortOverlayPostsByRecency(posts: OverlayFeedPost[]): OverlayFeedPost[] {
  return [...posts].sort((a, b) => {
    const aUnconfirmed = !a.height || a.height <= 0
    const bUnconfirmed = !b.height || b.height <= 0
    if (aUnconfirmed !== bUnconfirmed) {
      return aUnconfirmed ? -1 : 1
    }
    if (!aUnconfirmed && a.height !== b.height) {
      return b.height - a.height
    }
    return (b.timestamp ?? 0) - (a.timestamp ?? 0)
  })
}

export async function hydrateOverlayFeed(
  posts: OverlayFeedPost[],
  author: BapAuthor | null,
  options?: {
    sortByRecency?: boolean
    /** Skip re-calling JungleBus when the caller already resolved unconfirmed heights. */
    heightsResolved?: boolean
    /** Current tip height; when > 0 and `lockSummaryByPost` is omitted, hydrates active lock summaries in parallel. */
    tipHeight?: number
    /** Pre-computed active lock summaries keyed by lowercase post txid (e.g. from top-feed ranking). */
    lockSummaryByPost?: Record<string, OverlayPostLockSummary>
  }
): Promise<HydratedPost[]> {
  if (posts.length === 0) return []

  const resolvedPosts = options?.heightsResolved
    ? posts
    : await resolveUnconfirmedPostHeights(posts)
  for (const post of resolvedPosts) {
    if (post.height > 0) {
      rememberConfirmedPostHeight(post.txid, post.height, post.timestamp)
    }
  }

  const orderedPosts = options?.sortByRecency
    ? sortOverlayPostsByRecency(resolvedPosts)
    : resolvedPosts

  const needAuthors = !author
  // Only fetch JungleBus block headers for confirmed posts that don't already have an overlay timestamp.
  const heightsNeedingBlockTime = orderedPosts
    .filter((post) => post.height > 0 && !overlayTimestampToIso(post.timestamp))
    .map((post) => post.height)
  const shouldFetchLockSummaries =
    !options?.lockSummaryByPost && typeof options?.tipHeight === 'number' && options.tipHeight > 0

  const [authors, blockTimes, fetchedSummaries] = await Promise.all([
    needAuthors ? resolveOverlayPostAuthors(orderedPosts) : Promise.resolve(new Map<string, BapAuthor>()),
    heightsNeedingBlockTime.length > 0
      ? resolveBlockTimes(heightsNeedingBlockTime)
      : Promise.resolve(new Map<number, string>()),
    shouldFetchLockSummaries
      ? loadActiveLockSummariesForPosts(
          orderedPosts.map((post) => post.txid),
          options!.tipHeight!
        ).catch((error) => {
          console.warn('[hydrate-post] active lock summary hydration failed', error)
          return null
        })
      : Promise.resolve(null),
  ])

  const lockSummaries = options?.lockSummaryByPost ?? fetchedSummaries
  const nowIso = new Date().toISOString()
  return orderedPosts.map((post) =>
    overlayPostToHydrated(
      post,
      author ?? (post.address ? authors.get(post.address) ?? null : null),
      resolveOverlayCreatedAt(post, blockTimes, nowIso),
      lockSummaries?.[post.txid.toLowerCase()]
    )
  )
}

export async function fetchHydratedOverlayPostByTxid(
  txid: string,
  options?: { tipHeight?: number }
): Promise<HydratedPost | null> {
  const posts = await fetchOverlayPostsByTxids([txid])
  const rawOverlay = posts.find((post) => post.txid === txid) ?? posts[0]
  if (!rawOverlay) return null

  const [overlay] = await resolveUnconfirmedPostHeights([rawOverlay])
  if (overlay.height > 0) {
    rememberConfirmedPostHeight(overlay.txid, overlay.height, overlay.timestamp)
  }

  const needsBlockTime = overlay.height > 0 && !overlayTimestampToIso(overlay.timestamp)
  const [authors, blockTimes, lockSummaries] = await Promise.all([
    overlay.address
      ? resolveOverlayPostAuthors([overlay])
      : Promise.resolve(new Map<string, BapAuthor>()),
    needsBlockTime ? resolveBlockTimes([overlay.height]) : Promise.resolve(new Map<number, string>()),
    options?.tipHeight && options.tipHeight > 0
      ? loadActiveLockSummariesForPosts([overlay.txid], options.tipHeight).catch(() => null)
      : Promise.resolve(null),
  ])

  const author = overlay.address ? authors.get(overlay.address) ?? null : null
  const createdAt = resolveOverlayCreatedAt(
    overlay,
    blockTimes,
    new Date().toISOString()
  )
  return overlayPostToHydrated(
    overlay,
    author,
    createdAt,
    lockSummaries?.[overlay.txid.toLowerCase()]
  )
}

/** Tx detail loads the post from the overlay. */
export async function loadTxPagePost(txid: string): Promise<HydratedPost | null> {
  return fetchHydratedOverlayPostByTxid(txid).catch(() => null)
}
