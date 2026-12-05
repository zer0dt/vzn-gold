'use client'

const ORIGIN_ID = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim() ?? ''

export const OVERLAY_POSTS_TOPIC = 'tm_bsocial'
export const OVERLAY_TOKEN_TOPIC = ORIGIN_ID ? `id:${ORIGIN_ID}` : ''

type TopicListener = (data: string) => void

const ALL_TOPICS = OVERLAY_TOKEN_TOPIC
  ? [OVERLAY_POSTS_TOPIC, OVERLAY_TOKEN_TOPIC]
  : [OVERLAY_POSTS_TOPIC]

const listenersByTopic = new Map<string, Set<TopicListener>>()
let totalSubscribers = 0
let eventSource: EventSource | null = null
let connected = false

function ensureConnected(): void {
  if (eventSource || typeof EventSource === 'undefined') return

  const topicsParam = ALL_TOPICS.join(',')
  const es = new EventSource(`/api/overlay/stream?topics=${encodeURIComponent(topicsParam)}`)
  eventSource = es

  es.onopen = () => {
    connected = true
  }

  es.onerror = () => {
    connected = false
  }

  for (const topic of ALL_TOPICS) {
    es.addEventListener(topic, (event) => {
      const data =
        typeof (event as MessageEvent).data === 'string'
          ? (event as MessageEvent).data.trim()
          : ''
      const listeners = listenersByTopic.get(topic)
      if (!listeners || listeners.size === 0) return
      for (const listener of listeners) {
        listener(data)
      }
    })
  }
}

function maybeDisconnect(): void {
  if (totalSubscribers > 0 || !eventSource) return
  eventSource.close()
  eventSource = null
  connected = false
}

export function isOverlayStreamConnected(): boolean {
  return connected
}

/**
 * Subscribes to a topic on the single shared per-tab `/api/overlay/stream` EventSource.
 * Returns an unsubscribe function; the underlying connection closes automatically when
 * the last subscriber unmounts.
 */
export function subscribeOverlayStream(
  topic: string,
  listener: TopicListener
): () => void {
  if (!topic) return () => {}

  let set = listenersByTopic.get(topic)
  if (!set) {
    set = new Set()
    listenersByTopic.set(topic, set)
  }
  set.add(listener)
  totalSubscribers += 1
  ensureConnected()

  return () => {
    const current = listenersByTopic.get(topic)
    if (current?.delete(listener)) {
      totalSubscribers = Math.max(0, totalSubscribers - 1)
      if (current.size === 0) {
        listenersByTopic.delete(topic)
      }
    }
    maybeDisconnect()
  }
}
