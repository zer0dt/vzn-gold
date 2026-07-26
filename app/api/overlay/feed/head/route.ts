import { NextResponse } from 'next/server'

import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Lightweight newest-root-post probe for the NEW feed "show new posts" indicator.
 * Does not mirror into Supabase — just returns tip txids from the overlay.
 */
export async function GET() {
  try {
    const posts = await fetchRecentOverlayPosts({ limit: 10, offset: 0 })
    return NextResponse.json({
      txids: posts.map((post) => post.txid).filter(Boolean),
      head: posts[0]?.txid ?? null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
