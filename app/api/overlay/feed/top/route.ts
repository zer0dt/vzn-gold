import { NextResponse } from 'next/server'

import { fetchOverlayTopFeed } from '@/app/lib/overlay/top-feed'
import { MAIN_FEED_PAGE_SIZE } from '@/app/lib/posts'
import type { MainFeedTimePeriod } from '@/app/lib/query-keys'

const PERIODS = new Set<MainFeedTimePeriod>(['100', '1k', '5k', '50k', 'all'])
const LEGACY_PERIOD_MAP: Record<string, MainFeedTimePeriod> = {
  '24h': '100',
  week: '1k',
  month: '5k',
  year: '50k',
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawPeriod = (searchParams.get('period') || '100').toLowerCase()
  const timePeriod = (LEGACY_PERIOD_MAP[rawPeriod] ?? rawPeriod) as MainFeedTimePeriod
  if (!PERIODS.has(timePeriod)) {
    return NextResponse.json({ error: 'Invalid period' }, { status: 400 })
  }

  const blockHeight = Math.max(Number(searchParams.get('blockHeight') ?? 0) || 0, 0)
  const page = Math.max(Number(searchParams.get('page') ?? 0) || 0, 0)
  const pageSize = Math.min(
    Number(searchParams.get('limit') ?? MAIN_FEED_PAGE_SIZE) || MAIN_FEED_PAGE_SIZE,
    50
  )
  const refresh = searchParams.get('refresh') === '1'

  try {
    const result = await fetchOverlayTopFeed({
      timePeriod,
      blockHeight: blockHeight > 0 ? blockHeight : undefined,
      page,
      pageSize,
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
      { error: `Top feed unavailable: ${message}` },
      { status: 502 }
    )
  }
}
