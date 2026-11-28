import {
  fetchOverlayReplies,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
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
  const replies = await fetchOverlayReplies({ txid: postTxid, limit: options?.limit })
  if (replies.length === 0) {
    return []
  }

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
        author_address: reply.address || null,
        profile: {
          username: author?.username ?? null,
          avatar_url: author?.avatar_url ?? null,
          bap_id: author?.bap_id ?? null,
        },
      }
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
}
