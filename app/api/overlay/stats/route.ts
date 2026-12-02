import { NextResponse } from 'next/server'

import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function GET() {
  try {
    const overlayUrl = getOneSatStackUrl()
    const upstream = await fetch(`${overlayUrl}/llm21/stats`, {
      cache: 'no-store',
      headers: overlayUpstreamHeaders(overlayUrl),
    })
    const payload = await upstream.json()
    return NextResponse.json(payload, { status: upstream.status })
  } catch (error) {
    return NextResponse.json(
      { error: `overlay unreachable: ${errorMessage(error)}` },
      { status: 502 }
    )
  }
}
