'use client'

import { useEffect, useRef } from 'react'

type Options = {
  /** When false, pause watching (e.g. feed not active). */
  enabled?: boolean
  /** True once the NEW feed has finished its initial load (empty is fine). */
  ready?: boolean
  /** Called once per unseen root-post txid. */
  onNewPostTxid: (txid: string) => void
  /** Seed of txids already shown in the feed. */
  knownTxids: Iterable<string>
  /** Fallback poll interval in milliseconds when SSE is disconnected. */
  pollIntervalMs?: number
}

const TXID_RE = /^[0-9a-fA-F]{64}$/

/**
 * Watches the bsocial overlay for newly admitted posts in real time via
 * `/api/overlay/stream?topics=tm_bsocial` (proxied from 1sat-stack `/1sat/sse`),
 * falling back to `/api/overlay/feed/head` polling only if SSE is disconnected.
 */
export function useOverlayNewPosts({
  enabled = true,
  ready = false,
  onNewPostTxid,
  knownTxids,
  pollIntervalMs = 20_000,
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
    let sseConnected = false
    let eventSource: EventSource | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null

    const noteTxid = (txid: string) => {
      const cleaned = txid.trim()
      if (!cleaned || !watchingRef.current) return
      if (knownRef.current.has(cleaned)) return
      knownRef.current.add(cleaned)
      onNewRef.current(cleaned)
    }

    const fetchHeadTxids = async (): Promise<string[]> => {
      const response = await fetch('/api/overlay/feed/head', { cache: 'no-store' })
      if (!response.ok) return []
      const payload = (await response.json()) as { txids?: string[] }
      return (payload.txids ?? []).filter(Boolean)
    }

    const pollHead = async () => {
      if (typeof document !== 'undefined' && document.hidden) return
      try {
        for (const txid of await fetchHeadTxids()) {
          noteTxid(txid)
        }
      } catch {
        // ignore transient network errors
      }
    }

    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void pollHead()
      }
    }

    const start = async () => {
      // Seed tip txids silently so the current head never looks "new".
      try {
        for (const txid of await fetchHeadTxids()) {
          knownRef.current.add(txid)
        }
      } catch {
        // ignore initial probe error; SSE / fallback poll will retry
      }
      if (cancelled) return
      watchingRef.current = true

      if (typeof EventSource !== 'undefined') {
        const es = new EventSource('/api/overlay/stream?topics=tm_bsocial')
        eventSource = es

        es.onopen = () => {
          sseConnected = true
        }

        es.onerror = () => {
          sseConnected = false
        }

        es.addEventListener('tm_bsocial', (event) => {
          if (cancelled) return
          const raw = typeof (event as MessageEvent).data === 'string'
            ? (event as MessageEvent).data.trim()
            : ''
          if (TXID_RE.test(raw)) {
            noteTxid(raw)
          } else {
            void pollHead()
          }
        })
      }

      document.addEventListener('visibilitychange', onVisibilityChange)

      // Gentle fallback poll when SSE is disconnected.
      pollTimer = setInterval(() => {
        if (!sseConnected) {
          void pollHead()
        }
      }, pollIntervalMs)
    }

    void start()

    return () => {
      cancelled = true
      watchingRef.current = false
      if (eventSource) {
        eventSource.close()
        eventSource = null
      }
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [enabled, ready, pollIntervalMs])
}
