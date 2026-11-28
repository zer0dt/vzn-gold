import { NextResponse } from 'next/server'

import { fetchHydratedOverlayReplies } from '@/app/lib/overlay/mirror-post'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const postTxid = searchParams.get('post_txid')
    const limit = parseInt(searchParams.get('limit') || '50', 10)

    if (!postTxid) {
      return NextResponse.json({ error: 'Missing post_txid' }, { status: 400 })
    }

    const replies = await fetchHydratedOverlayReplies(postTxid, { limit })

    return NextResponse.json({
      replies,
      hasMore: replies.length >= limit,
      totalCount: replies.length,
    })
  } catch (error) {
    console.error('GET /api/replies - overlay error:', {
      error,
      stack: (error as Error).stack,
      timestamp: new Date().toISOString(),
    })
    return NextResponse.json(
      {
        error: 'Failed to fetch replies',
        replies: [],
        hasMore: false,
        totalCount: 0,
      },
      { status: 500 }
    )
  }
}
