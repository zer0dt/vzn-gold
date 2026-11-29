import {
  fetchOverlayReplies,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
  resolveUnconfirmedPostHeights,
} from '@/app/lib/overlay/bsocial'
import { resolveOverlayPostAuthors } from '@/app/lib/bap/identity'

/** A reply shaped like a legacy `replies` row so one code path renders both sources. */
export type HydratedOverlayReply = {
  txid: string
  post_txid: string
  user_id: string | null
  content: string
  has_image: boolean
  created_at: string
  block_height: number | null
  author_address: string | null
  profile: {
    username: string | null
    avatar_url: string | null
    bap_id?: string | null
  } | null
}

/**
 * Loads a thread from the bsocial overlay and resolves BAP name/avatar from 1Sat.
 */
export async function fetchHydratedOverlayReplies(
  postTxid: string,
  options?: { limit?: number }
): Promise<HydratedOverlayReply[]> {
  const rawReplies = await fetchOverlayReplies({ txid: postTxid, limit: options?.limit })
  if (rawReplies.length === 0) {
    return []
  }

  const replies = await resolveUnconfirmedPostHeights(rawReplies)

  const [authorsByAddress, blockTimes] = await Promise.all([
    resolveOverlayPostAuthors(replies),
    resolveBlockTimes(replies.map((reply) => reply.height)),
  ])

  const nowIso = new Date().toISOString()

  return replies
    .map((reply) => {
      const author = authorsByAddress.get(reply.address) ?? null
      return {
        txid: reply.txid,
        post_txid: postTxid,
        user_id: null,
        content: reply.content,
        has_image: reply.hasImage,
        created_at: resolveOverlayCreatedAt(reply, blockTimes, nowIso),
        block_height: typeof reply.height === 'number' ? reply.height : null,
        author_address: reply.address || null,
        profile: {
          username: author?.username ?? null,
          avatar_url: author?.avatar_url ?? null,
          bap_id: author?.bap_id ?? null,
        },
      }
    })
    .sort((a, b) => {
      const ha = typeof a.block_height === 'number' && a.block_height > 0 ? a.block_height : Number.MAX_SAFE_INTEGER
      const hb = typeof b.block_height === 'number' && b.block_height > 0 ? b.block_height : Number.MAX_SAFE_INTEGER
      return hb - ha || Date.parse(b.created_at) - Date.parse(a.created_at)
    })
}
