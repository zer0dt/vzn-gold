import { NextResponse } from 'next/server'

import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { fetchOverlayNewFeed } from '@/app/lib/overlay/new-feed'
import { MAIN_FEED_PAGE_SIZE } from '@/app/lib/posts'

const MAX_LIMIT = 50

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const limit = Math.min(
    Number(searchParams.get('limit') ?? MAIN_FEED_PAGE_SIZE) || MAIN_FEED_PAGE_SIZE,
    MAX_LIMIT
  )
  const offset = Math.max(Number(searchParams.get('offset') ?? 0) || 0, 0)
  const app = searchParams.get('app')?.trim() || DEFAULT_APP_NAME
  const blockHeight = Math.max(Number(searchParams.get('blockHeight') ?? 0) || 0, 0)
  const refresh = searchParams.get('refresh') === '1'

  try {
    const result = await fetchOverlayNewFeed({
      limit,
      offset,
      app,
      blockHeight: blockHeight > 0 ? blockHeight : undefined,
      refresh,
    })

    return NextResponse.json(
      {
        posts: result.data,
        nextOffset: result.nextPage,
      },
      {
        headers: {
          'Cache-Control': refresh
            ? 'no-store, no-cache, must-revalidate, max-age=0'
            : 'public, s-maxage=5, stale-while-revalidate=30',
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
