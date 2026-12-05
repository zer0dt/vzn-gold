import { bumpOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const globalState = globalThis as typeof globalThis & {
  __vznOverlaySseInvalidatorStarted?: boolean
}

const INITIAL_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 15_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Maintains a single server-side SSE connection to 1sat-stack's `/1sat/sse/:topics`
 * and bumps the in-process overlay cache epochs the instant a new post, mint, or
 * lock-like is admitted (whether locally, on EC2, via HTTP peer sync, or JungleBus).
 */
export function startOverlayCacheInvalidator(): void {
  if (globalState.__vznOverlaySseInvalidatorStarted) return
  globalState.__vznOverlaySseInvalidatorStarted = true

  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  const tokenTopic = originId ? `id:${originId}` : null
  const topics = tokenTopic ? `tm_bsocial,${tokenTopic}` : 'tm_bsocial'

  void (async () => {
    let backoffMs = INITIAL_BACKOFF_MS

    while (true) {
      const stackUrl = getOneSatStackUrl()
      const url = `${stackUrl}/1sat/sse/${encodeURIComponent(topics)}`

      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: overlayUpstreamHeaders(stackUrl, {
            Accept: 'text/event-stream',
          }),
          cache: 'no-store',
        })

        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`)
        }

        backoffMs = INITIAL_BACKOFF_MS
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let currentEvent = ''

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''

          for (const rawLine of lines) {
            const line = rawLine.trimEnd()
            if (line === '') {
              if (currentEvent === 'tm_bsocial') {
                bumpOverlayCacheEpoch('posts')
              } else if (tokenTopic && currentEvent === tokenTopic) {
                bumpOverlayCacheEpoch('locks')
              }
              currentEvent = ''
            } else if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim()
            }
          }
        }
      } catch (error) {
        if (process.env.NODE_ENV !== 'test') {
          const msg = error instanceof Error ? error.message : String(error)
          console.warn(`[overlay-sse] reconnecting in ${backoffMs}ms (${msg})`)
        }
      }

      await sleep(backoffMs)
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
    }
  })()
}
