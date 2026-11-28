import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: string }).name
  return name === 'AbortError' || name === 'ResponseAborted'
}

/**
 * Proxies the BSV-21 overlay SSE for `id:{originId}`. Each event is named after that key and
 * carries one admitted outpoint as `txid.vout`.
 */
export async function GET(request: Request) {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return new Response(JSON.stringify({ error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    })
  }

  const stackUrl = getOneSatStackUrl()
  // The overlay does not decode the path: a percent-encoded colon subscribes to a key that never fires.
  const upstreamURL = `${stackUrl}/1sat/sse/id:${originId}`

  try {
    const upstream = await fetch(upstreamURL, {
      method: 'GET',
      cache: 'no-store',
      headers: overlayUpstreamHeaders(stackUrl, {
        accept: 'text/event-stream',
        'cache-control': 'no-cache',
      }),
      signal: request.signal,
    })

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '')
      return new Response(
        JSON.stringify({ error: `Overlay subscribe failed (${upstream.status}): ${text.slice(0, 200)}` }),
        { status: 502, headers: { 'content-type': 'application/json' } }
      )
    }

    return new Response(upstream.body, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
    })
  } catch (error) {
    if (isAbortError(error) || request.signal.aborted) {
      return new Response(null, { status: 499 })
    }
    throw error
  }
}
