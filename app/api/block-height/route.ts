import { type NextRequest, NextResponse } from 'next/server'

import { fetchLiveBlockHeight } from '@/app/lib/block-height'
import { BLOCK_HEIGHT_POLL_INTERVAL_MS } from '@/app/lib/block-height-poll'

type CachedChain = { height: number; fetchedAt: number }

const globalHeightCache = globalThis as typeof globalThis & {
  __vznBlockHeightRouteCache?: CachedChain
}

function jsonResponse(height: number, fresh: boolean) {
  return NextResponse.json(
    { height, blockHeight: height, blocks: height },
    {
      headers: {
        'Cache-Control': fresh
          ? 'no-store, no-cache, must-revalidate, max-age=0'
          : 'public, s-maxage=5, stale-while-revalidate=15',
      },
    }
  )
}

export async function GET(request: NextRequest) {
  const fresh = request.nextUrl.searchParams.get('fresh') === '1'
  const now = Date.now()
  const cached = globalHeightCache.__vznBlockHeightRouteCache

  if (!fresh && cached && now - cached.fetchedAt < BLOCK_HEIGHT_POLL_INTERVAL_MS) {
    return jsonResponse(cached.height, false)
  }

  try {
    const height = await fetchLiveBlockHeight({ noStore: true })
    if (height > 0) {
      globalHeightCache.__vznBlockHeightRouteCache = { height, fetchedAt: now }
      return jsonResponse(height, fresh)
    }
    if (!fresh && cached) {
      return jsonResponse(cached.height, false)
    }
    return NextResponse.json(
      { error: 'Failed to fetch block height' },
      { status: 502 }
    )
  } catch (error) {
    console.error('Error fetching block height:', error)
    if (!fresh && cached) {
      return jsonResponse(cached.height, false)
    }
    return NextResponse.json(
      { error: 'Failed to fetch block height' },
      { status: 500 }
    )
  }
}
