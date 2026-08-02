import { normalizeOverlayBaseUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BSOCIAL_OVERLAY_URL = process.env.BSOCIAL_OVERLAY_URL ?? 'http://127.0.0.1:3001'

/**
 * Proxies bsocial-overlay Redis SSE (`/v1/subscribe/tm_bsocial`) so the browser can
 * listen for newly admitted root posts without talking to the overlay host directly.
 */
function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: string }).name
  // Next.js ResponseAborted + standard AbortError when the EventSource disconnects.
  return name === 'AbortError' || name === 'ResponseAborted'
}

export async function GET(request: Request) {
  const upstreamURL = `${normalizeOverlayBaseUrl(BSOCIAL_OVERLAY_URL)}/v1/subscribe/tm_bsocial`

  try {
    const upstream = await fetch(upstreamURL, {
      method: 'GET',
      cache: 'no-store',
      headers: overlayUpstreamHeaders(BSOCIAL_OVERLAY_URL, {
        accept: 'text/event-stream',
        'cache-control': 'no-cache',
      }),
      // Propagate client abort so the overlay subscription is cleaned up.
      signal: request.signal,
    })

    if (!upstream.ok || !upstream.body) {
      const text = await upstream.text().catch(() => '')
      return new Response(
        JSON.stringify({
          error: `Overlay subscribe failed (${upstream.status}): ${text.slice(0, 200)}`,
        }),
        { status: 502, headers: { 'content-type': 'application/json' } }
      )
    }

    return new Response(upstream.body, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Disable buffering on common proxies so events flush immediately.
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
