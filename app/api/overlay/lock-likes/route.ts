import { NextResponse } from 'next/server'

import {
  loadActiveLockSummariesForPosts,
  loadLockLikesForPosts,
} from '@/app/lib/overlay/lock-likes'

const MAX_POSTS = 100
const TXID = /^[0-9a-f]{64}$/i

/**
 * `GET ?post=<txid>[&post=<txid>…][&tip=<height>][&summary=1][&refresh=1]`
 * - default: full lock-likes with resolved locker profiles per post (for the Lock Terminal popover)
 * - `summary=1`: lightweight `{ totalSats, count }` per post with zero BAP profile lookups
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const refresh = searchParams.get('refresh') === '1'
  const summaryOnly = searchParams.get('summary') === '1'
  const tip = Math.max(Number(searchParams.get('tip') ?? 0) || 0, 0)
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

  const cacheHeader = refresh
    ? 'no-store, no-cache, must-revalidate, max-age=0'
    : 'public, s-maxage=5, stale-while-revalidate=30'

  try {
    if (summaryOnly) {
      return NextResponse.json(
        {
          summariesByPost: await loadActiveLockSummariesForPosts(posts, tip, {
            refresh,
          }),
        },
        { headers: { 'Cache-Control': cacheHeader } }
      )
    }

    return NextResponse.json(
      {
        likesByPost: await loadLockLikesForPosts(posts, {
          refresh,
          tip: tip > 0 ? tip : undefined,
        }),
      },
      { headers: { 'Cache-Control': cacheHeader } }
    )
  } catch (error) {
    console.error('[lock-likes] lookup failed', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Lock-like lookup failed' },
      { status: 502 }
    )
  }
}
