'use client'

import { useEffect, useRef } from 'react'

import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'

type Options = {
  /** When false, pause SSE + polling (e.g. user is on the Top tab). */
  enabled?: boolean
  /** True once the NEW feed has finished its initial load (empty is fine). */
  ready?: boolean
  /** Called once per unseen root-post txid. */
  onNewPostTxid: (txid: string) => void
  /** Seed of txids already shown in the feed. */
  knownTxids: Iterable<string>
  /** Fallback / soft poll interval. */
  pollIntervalMs?: number
}

/**
 * Watches the bsocial overlay for newly admitted root posts (Twetch SSE → processBSocial,
 * mempool, /v1/ingest, etc.) and notifies the feed so it can show "Show new posts".
 *
 * Prefers `/api/overlay/feed/stream` (Redis SSE). Also soft-polls `/api/overlay/feed/head`.
 */
export function useOverlayNewPosts({
  enabled = true,
  ready = false,
  onNewPostTxid,
  knownTxids,
  pollIntervalMs = 12_000,
}: Options) {
  const onNewRef = useRef(onNewPostTxid)
  const knownRef = useRef(new Set<string>())
  const watchingRef = useRef(false)

  useEffect(() => {
    onNewRef.current = onNewPostTxid
  }, [onNewPostTxid])

  useEffect(() => {
    for (const txid of knownTxids) {
      if (txid) knownRef.current.add(txid)
    }
  }, [knownTxids])

  useEffect(() => {
    if (!enabled || !ready) return

    let cancelled = false
    let es: EventSource | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let sseRetryTimer: ReturnType<typeof setTimeout> | null = null

    const noteTxid = (txid: string) => {
      if (!txid || !watchingRef.current) return
      if (knownRef.current.has(txid)) return
      knownRef.current.add(txid)
      onNewRef.current(txid)
    }

    const fetchHeadTxids = async (): Promise<string[]> => {
      const response = await fetch('/api/overlay/feed/head', { cache: 'no-store' })
      if (!response.ok) return []
      const payload = (await response.json()) as { txids?: string[] }
      return (payload.txids ?? []).filter(Boolean)
    }

    const pollHead = async () => {
      try {
        for (const txid of await fetchHeadTxids()) {
          noteTxid(txid)
        }
      } catch {
        // ignore transient network errors
      }
    }

    const startPolling = () => {
      if (pollTimer || cancelled) return
      pollTimer = setInterval(() => {
        void pollHead()
      }, pollIntervalMs)
    }

    const connectSSE = () => {
      if (cancelled) return
      es?.close()
      es = new EventSource('/api/overlay/feed/stream')

      const handlePayload = (raw: string) => {
        try {
          const data = JSON.parse(raw) as {
            type?: string
            txid?: string
            app?: string
          }
          if (data.type !== 'post' || !data.txid) return
          if (data.app !== DEFAULT_APP_NAME) return
          noteTxid(data.txid)
        } catch {
          // Non-JSON publish payloads are ignored.
        }
      }

      es.addEventListener('tm_bsocial', (event) => {
        handlePayload((event as MessageEvent<string>).data)
      })
      es.onmessage = (event) => {
        handlePayload(event.data)
      }
      es.onerror = () => {
        es?.close()
        es = null
        if (sseRetryTimer) clearTimeout(sseRetryTimer)
        sseRetryTimer = setTimeout(connectSSE, 8_000)
      }
    }

    const start = async () => {
      // Seed tip txids silently so the current head never looks "new".
      try {
        for (const txid of await fetchHeadTxids()) {
          knownRef.current.add(txid)
        }
      } catch {
        // proceed anyway — feed-known txids are already seeded
      }
      if (cancelled) return
      watchingRef.current = true
      connectSSE()
      startPolling()
    }

    void start()

    return () => {
      cancelled = true
      watchingRef.current = false
      es?.close()
      if (pollTimer) clearInterval(pollTimer)
      if (sseRetryTimer) clearTimeout(sseRetryTimer)
    }
  }, [enabled, ready, pollIntervalMs])
}
