import type { SupabaseClient } from '@supabase/supabase-js'

import type { Profile } from '@/types'
import {
  fetchOverlayPostsByTxids,
  fetchOverlayReplies,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { shortenAddress } from '@/app/lib/overlay/address'
import { createServiceRoleClient } from '@/utils/supabase/server'

const PROFILE_BY_ADDRESS_SELECT =
  'user_id, username, avatar_url, cover_url, bap_id, created_at, updated_at, owner_address'

type ProfileWithAddress = Profile & { owner_address?: string | null }

export type MirroredPost = {
  post: OverlayFeedPost
  userId: string | null
  profile: ProfileWithAddress | null
  createdAt: string
}

export async function resolveProfilesByAddress(
  supabase: SupabaseClient,
  addresses: string[]
): Promise<Map<string, ProfileWithAddress>> {
  const unique = [...new Set(addresses.filter(Boolean))]
  const byAddress = new Map<string, ProfileWithAddress>()
  if (unique.length === 0) {
    return byAddress
  }

  const { data, error } = await supabase
    .from('profiles')
    .select(PROFILE_BY_ADDRESS_SELECT)
    .in('owner_address', unique)

  if (error || !Array.isArray(data)) {
    return byAddress
  }

  for (const profile of data as ProfileWithAddress[]) {
    if (profile.owner_address) {
      byAddress.set(profile.owner_address, profile)
    }
  }

  return byAddress
}

/**
 * Writes a `posts` row for every overlay post that lacks one. Likes carry a foreign key
 * to `posts.txid`, and `get_active_locks` joins from `posts`, so a chain-only post cannot
 * be locked or ranked until it exists in Postgres. `user_id` stays null when no profile
 * claims the signing address, which is why the column is nullable.
 */
export async function mirrorOverlayPosts(
  posts: OverlayFeedPost[],
  options?: { supabase?: SupabaseClient }
): Promise<MirroredPost[]> {
  if (posts.length === 0) {
    return []
  }

  const supabase = options?.supabase ?? createServiceRoleClient()

  const [profileByAddress, blockTimes] = await Promise.all([
    resolveProfilesByAddress(supabase, posts.map((post) => post.address)),
    resolveBlockTimes(posts.map((post) => post.height)),
  ])

  const nowIso = new Date().toISOString()
  const mirrored: MirroredPost[] = posts.map((post) => {
    const profile = profileByAddress.get(post.address) ?? null
    return {
      post,
      profile,
      userId: profile?.user_id ?? null,
      createdAt: resolveOverlayCreatedAt(post, blockTimes, nowIso),
    }
  })

  const rows = mirrored.map((entry) => ({
    txid: entry.post.txid,
    user_id: entry.userId,
    content: entry.post.content,
    has_image: entry.post.hasImage,
    created_at: entry.createdAt,
    author_address: entry.post.address || null,
    app: entry.post.app || null,
  }))

  // ignoreDuplicates keeps an existing row authoritative: a post created through this app
  // already has the correct user_id and created_at, and must not be flattened by chain data.
  const { error } = await supabase.from('posts').upsert(rows, {
    onConflict: 'txid',
    ignoreDuplicates: true,
  })

  if (error) {
    throw new Error(`Failed to mirror overlay posts: ${error.message}`)
  }

  // Backfill app on rows that were mirrored before the column existed (ignoreDuplicates
  // skips them). Safe: app is overlay metadata, never owned by a local write path.
  const missingApp = mirrored.filter((entry) => entry.post.app)
  if (missingApp.length > 0) {
    await Promise.all(
      missingApp.map((entry) =>
        supabase
          .from('posts')
          .update({ app: entry.post.app })
          .eq('txid', entry.post.txid)
          .is('app', null)
      )
    )
  }

  return mirrored
}

/** A reply shaped like a `replies` row so both sources render through one code path. */
export type HydratedOverlayReply = {
  txid: string
  post_txid: string
  user_id: string | null
  content: string
  has_image: boolean
  created_at: string
  author_address: string | null
  profile: { username: string | null; avatar_url: string | null } | null
}

/**
 * Loads a thread's replies from the overlay and resolves identity and timestamps. These are
 * not mirrored into the `replies` table: nothing holds a foreign key to a reply, so there is
 * no correctness reason to write them, and doing it on every sheet open would mean writes
 * for reads.
 */
export async function fetchHydratedOverlayReplies(
  postTxid: string,
  options?: { supabase?: SupabaseClient; limit?: number }
): Promise<HydratedOverlayReply[]> {
  const replies = await fetchOverlayReplies({ txid: postTxid, limit: options?.limit })
  if (replies.length === 0) {
    return []
  }

  const supabase = options?.supabase ?? createServiceRoleClient()
  const [profileByAddress, blockTimes] = await Promise.all([
    resolveProfilesByAddress(supabase, replies.map((reply) => reply.address)),
    resolveBlockTimes(replies.map((reply) => reply.height)),
  ])

  const nowIso = new Date().toISOString()

  return replies.map((reply) => {
    const profile = profileByAddress.get(reply.address) ?? null
    return {
      txid: reply.txid,
      post_txid: postTxid,
      user_id: profile?.user_id ?? null,
      content: reply.content,
      has_image: reply.hasImage,
      created_at: resolveOverlayCreatedAt(reply, blockTimes, nowIso),
      author_address: reply.address || null,
      profile: profile
        ? {
            username: profile.username,
            avatar_url: profile.avatar_url,
            bap_id: profile.bap_id ?? null,
          }
        : reply.address
          ? { username: shortenAddress(reply.address), avatar_url: null }
          : null,
    }
  })
}

/**
 * Guarantees a `posts` row exists for a txid before a like references it. Returns false
 * when the post is unknown to both Postgres and the overlay, so callers can surface a
 * clearer failure than a foreign key violation.
 */
export async function ensurePostRow(txid: string): Promise<boolean> {
  const supabase = createServiceRoleClient()

  const { data: existing } = await supabase
    .from('posts')
    .select('txid')
    .eq('txid', txid)
    .maybeSingle()

  if (existing) {
    return true
  }

  const overlayPosts = await fetchOverlayPostsByTxids([txid])
  if (overlayPosts.length === 0) {
    return false
  }

  await mirrorOverlayPosts(overlayPosts, { supabase })
  return true
}
