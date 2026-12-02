import { NextResponse } from 'next/server'

import {
  fetchBapOverlayProfileLikedPage,
  fetchBapOverlayProfilePage,
  fetchBapOverlayProfileTopPage,
} from '@/app/lib/overlay/profile-feed'
import { PROFILE_FEED_LIMIT } from '@/app/lib/posts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function tipHeight(): Promise<number> {
  try {
    const response = await fetch(
      'https://api.whatsonchain.com/v1/bsv/main/chain/info',
      { cache: 'no-store' }
    )
    if (!response.ok) return 0
    const data = (await response.json()) as { blocks?: number }
    return typeof data.blocks === 'number' ? data.blocks : 0
  } catch {
    return 0
  }
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const bapId = searchParams.get('bapId')?.trim() || ''
  if (!bapId) {
    return NextResponse.json({ error: 'bapId is required' }, { status: 400 })
  }

  const tab = (searchParams.get('tab')?.trim() || 'new') as
    | 'new'
    | 'top'
    | 'liked'
  const limit = Math.min(
    Number(searchParams.get('limit') ?? PROFILE_FEED_LIMIT) || PROFILE_FEED_LIMIT,
    50
  )
  const offset = Math.max(Number(searchParams.get('offset') ?? 0) || 0, 0)

  try {
    const tip =
      tab === 'new'
        ? 0
        : Number(searchParams.get('blockHeight') ?? 0) || (await tipHeight())

    const page =
      tab === 'top'
        ? await fetchBapOverlayProfileTopPage({
            bapId,
            offset,
            tipHeight: tip,
            limit,
          })
        : tab === 'liked'
          ? await fetchBapOverlayProfileLikedPage({
              bapId,
              offset,
              tipHeight: tip,
              limit,
            })
          : await fetchBapOverlayProfilePage({ bapId, offset, limit })

    return NextResponse.json(
      {
        posts: page.data,
        nextOffset: page.nextPage,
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
      { error: `BAP profile feed unavailable: ${message}` },
      { status: 502 }
    )
  }
}
