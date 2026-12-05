import { NextResponse } from 'next/server'

import {
  areAllHubTopics,
  subscribeServerOverlayEvents,
} from '@/app/lib/overlay/sse-invalidator'
import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const SAFE_TOPICS_RE = /^[A-Za-z0-9_,:.-]+$/
const KEEPALIVE_INTERVAL_MS = 15_000

function formatSseFrame(topic: string, data: string, id?: string): string {
  const safeData = data.replace(/\r?\n/g, '\ndata: ')
  return id
    ? `event: ${topic}\ndata: ${safeData}\nid: ${id}\n\n`
    : `event: ${topic}\ndata: ${safeData}\n\n`
}

/**
 * Streams 1sat-stack's `/1sat/sse/:topics` Server-Sent Events to browser clients.
 * Standard topics (`tm_bsocial`, `id:<originId>`) fan out from the single shared
 * in-process upstream SSE hub so N browser tabs consume only 1 upstream socket.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawTopics = (searchParams.get('topics') || 'tm_bsocial').trim()
  if (!rawTopics || !SAFE_TOPICS_RE.test(rawTopics)) {
    return NextResponse.json({ error: 'Invalid topics parameter' }, { status: 400 })
  }

  const topics = rawTopics
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)

  if (areAllHubTopics(topics)) {
    const encoder = new TextEncoder()
    let cleanup: (() => void) | null = null

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false
        let keepaliveTimer: ReturnType<typeof setInterval> | null = null
        let unsubscribe: (() => void) | null = null

        const closeAll = () => {
          if (closed) return
          closed = true
          if (keepaliveTimer) {
            clearInterval(keepaliveTimer)
            keepaliveTimer = null
          }
          if (unsubscribe) {
            unsubscribe()
            unsubscribe = null
          }
          request.signal.removeEventListener('abort', closeAll)
          try {
            controller.close()
          } catch {
            // Stream already closed by consumer.
          }
        }
        cleanup = closeAll

        const safeEnqueue = (chunk: string) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(chunk))
          } catch {
            closeAll()
          }
        }

        safeEnqueue(': connected\n\n')

        unsubscribe = subscribeServerOverlayEvents(topics, (event) => {
          safeEnqueue(formatSseFrame(event.topic, event.data, event.id))
        })

        keepaliveTimer = setInterval(() => {
          safeEnqueue(': keepalive\n\n')
        }, KEEPALIVE_INTERVAL_MS)

        if (request.signal.aborted) {
          closeAll()
        } else {
          request.signal.addEventListener('abort', closeAll, { once: true })
        }
      },
      cancel() {
        cleanup?.()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  }

  // Fallback direct proxy for any non-standard custom topics.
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
