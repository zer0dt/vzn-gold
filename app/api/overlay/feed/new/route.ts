import { NextResponse } from 'next/server'

import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_LIMIT = 50

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const limit = Math.min(Number(searchParams.get('limit') ?? 5) || 5, MAX_LIMIT)
  const offset = Math.max(Number(searchParams.get('offset') ?? 0) || 0, 0)
  const app = searchParams.get('app')?.trim() || DEFAULT_APP_NAME

  try {
    const batch = await fetchRecentOverlayPosts({
      limit,
      offset,
      app,
    })
    const posts = await hydrateOverlayFeed(batch, null, { sortByRecency: true })
    const overlayExhausted = batch.length < limit

    return NextResponse.json(
      {
        posts,
        nextOffset: overlayExhausted ? null : offset + batch.length,
      },
      {
        headers: {
          'Cache-Control': 'public, s-maxage=5, stale-while-revalidate=30',
        },
      }
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Overlay feed unavailable: ${message}` },
      { status: 502 }
    )
  }
}
