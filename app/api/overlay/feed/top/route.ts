import { NextResponse } from 'next/server'

import { fetchOverlayTopFeed } from '@/app/lib/overlay/top-feed'
import { MAIN_FEED_PAGE_SIZE } from '@/app/lib/posts'
import type { MainFeedTimePeriod } from '@/app/lib/query-keys'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PERIODS = new Set(['24h', 'week', 'month', 'year', 'all'])

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const timePeriod = (searchParams.get('period') || '24h') as MainFeedTimePeriod
  if (!PERIODS.has(timePeriod)) {
    return NextResponse.json({ error: 'Invalid period' }, { status: 400 })
  }

  const blockHeight = Math.max(Number(searchParams.get('blockHeight') ?? 0) || 0, 0)
  const page = Math.max(Number(searchParams.get('page') ?? 0) || 0, 0)
  const pageSize = Math.min(
    Number(searchParams.get('limit') ?? MAIN_FEED_PAGE_SIZE) || MAIN_FEED_PAGE_SIZE,
    50
  )

  try {
    const result = await fetchOverlayTopFeed({
      timePeriod,
      blockHeight,
      page,
      pageSize,
    })
    return NextResponse.json({
      posts: result.data,
      nextOffset: result.nextPage,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Top feed unavailable: ${message}` },
      { status: 502 }
    )
  }
}
