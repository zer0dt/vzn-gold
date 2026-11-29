import {
  resolveOverlayPostAuthors,
  withIndexedBapIdentity,
  type BapAuthor,
} from '@/app/lib/bap/identity'
import { shortenAddress } from '@/app/lib/overlay/address'
import {
  fetchOverlayPostsByTxids,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
  resolveUnconfirmedPostHeights,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { normalizePostRow, type HydratedPost } from '@/app/lib/posts'
import { buildFallbackProfile } from '@/app/lib/profile'
import type { Profile } from '@/types'

export function overlayPostToHydrated(
  post: OverlayFeedPost,
  author: BapAuthor | null,
  createdAt: string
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
  options?: { sortByRecency?: boolean }
): Promise<HydratedPost[]> {
  if (posts.length === 0) return []

  const resolvedPosts = await resolveUnconfirmedPostHeights(posts)
  const orderedPosts = options?.sortByRecency
    ? sortOverlayPostsByRecency(resolvedPosts)
    : resolvedPosts

  const needAuthors = !author
  const authors = needAuthors
    ? await resolveOverlayPostAuthors(orderedPosts)
    : new Map<string, BapAuthor>()

  const blockTimes = await resolveBlockTimes(orderedPosts.map((post) => post.height))
  const nowIso = new Date().toISOString()
  return orderedPosts.map((post) =>
    overlayPostToHydrated(
      post,
      author ?? (post.address ? authors.get(post.address) ?? null : null),
      resolveOverlayCreatedAt(post, blockTimes, nowIso)
    )
  )
}

export async function fetchHydratedOverlayPostByTxid(
  txid: string
): Promise<HydratedPost | null> {
  const posts = await fetchOverlayPostsByTxids([txid])
  const rawOverlay = posts.find((post) => post.txid === txid) ?? posts[0]
  if (!rawOverlay) return null

  const [overlay] = await resolveUnconfirmedPostHeights([rawOverlay])

  const [authors, blockTimes] = await Promise.all([
    overlay.address
      ? resolveOverlayPostAuthors([overlay])
      : Promise.resolve(new Map<string, BapAuthor>()),
    resolveBlockTimes([overlay.height]),
  ])

  const author = overlay.address ? authors.get(overlay.address) ?? null : null
  const createdAt = resolveOverlayCreatedAt(
    overlay,
    blockTimes,
    new Date().toISOString()
  )
  return overlayPostToHydrated(overlay, author, createdAt)
}

/** Tx detail loads the post from the overlay. */
export async function loadTxPagePost(txid: string): Promise<HydratedPost | null> {
  return fetchHydratedOverlayPostByTxid(txid).catch(() => null)
}
