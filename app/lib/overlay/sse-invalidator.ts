import { bumpOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export type OverlayServerSseEvent = {
  topic: string
  data: string
  id?: string
}

type ServerSseListener = (event: OverlayServerSseEvent) => void

const globalState = globalThis as typeof globalThis & {
  __vznOverlaySseInvalidatorStarted?: boolean
  __vznOverlaySseListeners?: Map<string, Set<ServerSseListener>>
}

const INITIAL_BACKOFF_MS = 1_000
const MAX_BACKOFF_MS = 15_000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getListenerMap(): Map<string, Set<ServerSseListener>> {
  return (globalState.__vznOverlaySseListeners ??= new Map())
}

export function getHubTopics(): string[] {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  return originId ? ['tm_bsocial', `id:${originId}`] : ['tm_bsocial']
}

export function areAllHubTopics(topics: string[]): boolean {
  if (topics.length === 0) return false
  const allowed = new Set(getHubTopics())
  return topics.every((topic) => allowed.has(topic))
}

function dispatchToListeners(event: OverlayServerSseEvent): void {
  const listeners = getListenerMap().get(event.topic)
  if (!listeners || listeners.size === 0) return
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // Never let one broken stream listener interrupt fan-out to other viewers.
    }
  }
}

/**
 * Subscribe a server-side consumer (such as `/api/overlay/stream`) to the single
 * shared upstream SSE connection to 1sat-stack.
 */
export function subscribeServerOverlayEvents(
  topics: string[],
  listener: ServerSseListener
): () => void {
  startOverlayCacheInvalidator()

  const map = getListenerMap()
  const uniqueTopics = [...new Set(topics.filter(Boolean))]
  for (const topic of uniqueTopics) {
    let set = map.get(topic)
    if (!set) {
      set = new Set()
      map.set(topic, set)
    }
    set.add(listener)
  }

  return () => {
    for (const topic of uniqueTopics) {
      const set = map.get(topic)
      if (!set) continue
      set.delete(listener)
      if (set.size === 0) {
        map.delete(topic)
      }
    }
  }
}

/**
 * Maintains a single server-side SSE connection to 1sat-stack's `/1sat/sse/:topics`,
 * bumps in-process overlay cache epochs on admission, and fans events out to all
 * connected browser clients on `/api/overlay/stream` without opening N upstream sockets.
 */
export function startOverlayCacheInvalidator(): void {
  if (globalState.__vznOverlaySseInvalidatorStarted) return
  globalState.__vznOverlaySseInvalidatorStarted = true

  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  const tokenTopic = originId ? `id:${originId}` : null
  const topics = getHubTopics().join(',')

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
        let currentDataLines: string[] = []
        let currentId = ''

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop() ?? ''

          for (const rawLine of lines) {
            const line = rawLine.trimEnd()
            if (line === '') {
              if (currentEvent) {
                if (currentEvent === 'tm_bsocial') {
                  bumpOverlayCacheEpoch('posts')
                } else if (tokenTopic && currentEvent === tokenTopic) {
                  bumpOverlayCacheEpoch('locks')
                }
                dispatchToListeners({
                  topic: currentEvent,
                  data: currentDataLines.join('\n'),
                  ...(currentId ? { id: currentId } : {}),
                })
              }
              currentEvent = ''
              currentDataLines = []
              currentId = ''
            } else if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim()
            } else if (line.startsWith('data:')) {
              currentDataLines.push(line.slice(5).trimStart())
            } else if (line.startsWith('id:')) {
              currentId = line.slice(3).trim()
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
