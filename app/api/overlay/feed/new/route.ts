import { NextResponse } from 'next/server'

import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'
import { shortenAddress } from '@/app/lib/overlay/address'
import { mirrorOverlayPosts } from '@/app/lib/overlay/mirror-post'
import { createServiceRoleClient } from '@/utils/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_LIMIT = 50

const LIKES_SELECT = `
  *,
  liker_profile:profiles!likes_user_id_fkey!left(user_id, username, avatar_url, cover_url, bap_id, created_at, updated_at)
`

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const limit = Math.min(Number(searchParams.get('limit') ?? 5) || 5, MAX_LIMIT)
  const offset = Math.max(Number(searchParams.get('offset') ?? 0) || 0, 0)
  const app = searchParams.get('app')?.trim() || undefined

  try {
    const overlayPosts = await fetchRecentOverlayPosts({ limit, offset, app })
    if (overlayPosts.length === 0) {
      return NextResponse.json({ posts: [] })
    }

    const supabase = createServiceRoleClient()
    const mirrored = await mirrorOverlayPosts(overlayPosts, { supabase })

    const { data: likeRows } = await supabase
      .from('likes')
      .select(LIKES_SELECT)
      .in(
        'post_txid',
        mirrored.map((entry) => entry.post.txid)
      )

    const likesByTxid = new Map<string, Record<string, unknown>[]>()
    for (const like of (likeRows ?? []) as unknown as Array<Record<string, unknown>>) {
      const postTxid = String(like.post_txid)
      const bucket = likesByTxid.get(postTxid)
      if (bucket) {
        bucket.push(like)
      } else {
        likesByTxid.set(postTxid, [like])
      }
    }

    const posts = mirrored.map(({ post, profile, userId, createdAt }) => ({
      txid: post.txid,
      content: post.content,
      has_image: post.hasImage,
      created_at: createdAt,
      user_id: userId,
      wallet_address: post.address || null,
      author_address: post.address || null,
      app: post.app,
      // Keep 0 (unconfirmed) distinct from missing so the UI can say "Unconfirmed".
      block_height: typeof post.height === 'number' ? post.height : null,
      profile:
        profile ??
        (post.address
          ? {
              user_id: '',
              username: shortenAddress(post.address),
              avatar_url: null,
              cover_url: null,
              created_at: createdAt,
              updated_at: createdAt,
            }
          : null),
      likes: likesByTxid.get(post.txid) ?? [],
      reply_count: post.replyCount,
    }))

    return NextResponse.json({ posts })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `Overlay feed unavailable: ${message}` }, { status: 502 })
  }
}
