import { NextResponse } from 'next/server'

import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { SingleFlightCache } from '@/app/lib/overlay/single-flight-cache'

export const dynamic = 'force-dynamic'

type FeedHeadPayload = {
  txids: string[]
  head: string | null
}

const globalHeadCache = globalThis as typeof globalThis & {
  __vznFeedHeadCache?: SingleFlightCache<FeedHeadPayload>
}

function getFeedHeadCache(): SingleFlightCache<FeedHeadPayload> {
  return (globalHeadCache.__vznFeedHeadCache ??= new SingleFlightCache<FeedHeadPayload>({
    maxEntries: 8,
    ttlMs: 30_000,
  }))
}

/**
 * Lightweight newest-root-post probe for the NEW feed "show new posts" indicator.
 * Coalesced via SingleFlightCache keyed by the SSE posts epoch so concurrent
 * browsers probing after a tm_bsocial event share one upstream lookup.
 */
export async function GET() {
  try {
    const epoch = String(getOverlayCacheEpoch('posts'))
    const payload = await getFeedHeadCache().getOrLoad('head:10', epoch, async () => {
      const posts = await fetchRecentOverlayPosts({ limit: 10, offset: 0 }) // app defaults to VZN.gold
      const txids = posts.map((post) => post.txid).filter(Boolean)
      return {
        txids,
        head: txids[0] ?? null,
      }
    })
    return NextResponse.json(payload, {
      headers: {
        'Cache-Control': 'public, s-maxage=2, stale-while-revalidate=15',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
