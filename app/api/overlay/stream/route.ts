import { NextResponse } from 'next/server'

import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SAFE_TOPICS_RE = /^[A-Za-z0-9_,:.-]+$/

/**
 * Proxies 1sat-stack's `/1sat/sse/:topics` Server-Sent Events stream to browser
 * clients over the same origin so port 8080 stays private on loopback.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawTopics = (searchParams.get('topics') || 'tm_bsocial').trim()
  if (!rawTopics || !SAFE_TOPICS_RE.test(rawTopics)) {
    return NextResponse.json({ error: 'Invalid topics parameter' }, { status: 400 })
  }

  const stackUrl = getBsocialStackUrl()
  const upstreamUrl = `${stackUrl}/1sat/sse/${encodeURIComponent(rawTopics)}`

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: overlayUpstreamHeaders(stackUrl, {
        Accept: 'text/event-stream',
      }),
      cache: 'no-store',
      signal: request.signal,
    })

    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: `Overlay SSE unavailable (${upstream.status})` },
        { status: 502 }
      )
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499 })
    }
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Overlay SSE connection failed: ${message}` },
      { status: 502 }
    )
  }
}
