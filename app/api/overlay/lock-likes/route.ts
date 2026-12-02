import { NextResponse } from 'next/server'

import { loadLockLikesForPosts } from '@/app/lib/overlay/lock-likes'

export const dynamic = 'force-dynamic'

const MAX_POSTS = 100
const TXID = /^[0-9a-f]{64}$/i

/** `GET ?post=<txid>[&post=<txid>…][&refresh=1]` → lock-likes per post from the bsv21 + bsocial overlays. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const refresh = searchParams.get('refresh') === '1'
  const posts = searchParams
    .getAll('post')
    .flatMap((value) => value.split(','))
    .map((value) => value.trim().toLowerCase())
    .filter((value) => TXID.test(value))

  if (posts.length === 0) {
    return NextResponse.json({ error: 'post txid is required' }, { status: 400 })
  }
  if (posts.length > MAX_POSTS) {
    return NextResponse.json({ error: `At most ${MAX_POSTS} posts per request` }, { status: 400 })
  }

  try {
    return NextResponse.json(
      { likesByPost: await loadLockLikesForPosts(posts, { refresh }) },
      {
        headers: {
          'Cache-Control': refresh
            ? 'no-store, no-cache, must-revalidate, max-age=0'
            : 'public, s-maxage=5, stale-while-revalidate=30',
        },
      }
    )
  } catch (error) {
    console.error('[lock-likes] lookup failed', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lock-like lookup failed' },
      { status: 502 }
    )
  }
}
