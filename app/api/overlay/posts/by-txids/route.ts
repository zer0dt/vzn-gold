import { NextResponse } from 'next/server'

import { fetchOverlayPostsByTxids } from '@/app/lib/overlay/bsocial'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Batch lookup for TOP-feed enrichment: reply counts + app/address when Postgres
 * rows are missing those fields after early mirrors.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const tx = searchParams.get('tx')?.trim() || ''
  const txids = [...new Set(tx.split(',').map((value) => value.trim()).filter(Boolean))]

  if (txids.length === 0) {
    return NextResponse.json({ posts: [] })
  }

  if (txids.length > 50) {
    return NextResponse.json({ error: 'At most 50 txids per request' }, { status: 400 })
  }

  try {
    const posts = await fetchOverlayPostsByTxids(txids)
    return NextResponse.json({
      posts: posts.map((post) => ({
        txid: post.txid,
        app: post.app || null,
        author_address: post.address || null,
        block_height: typeof post.height === 'number' ? post.height : null,
        reply_count: post.replyCount ?? 0,
      })),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `Overlay lookup unavailable: ${message}` }, { status: 502 })
  }
}
