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

export async function hydrateOverlayFeed(
  posts: OverlayFeedPost[],
  author: BapAuthor | null
): Promise<HydratedPost[]> {
  if (posts.length === 0) return []

  const needAuthors = !author
  const authors = needAuthors
    ? await resolveOverlayPostAuthors(posts)
    : new Map<string, BapAuthor>()

  const blockTimes = await resolveBlockTimes(posts.map((post) => post.height))
  const nowIso = new Date().toISOString()
  return posts.map((post) =>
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
  const overlay = posts.find((post) => post.txid === txid) ?? posts[0]
  if (!overlay) return null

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
