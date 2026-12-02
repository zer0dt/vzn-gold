'use client'

import { useEffect, useRef } from 'react'

type Options = {
  /** When false, pause polling (e.g. user is on the Top tab). */
  enabled?: boolean
  /** True once the NEW feed has finished its initial load (empty is fine). */
  ready?: boolean
  /** Called once per unseen root-post txid. */
  onNewPostTxid: (txid: string) => void
  /** Seed of txids already shown in the feed. */
  knownTxids: Iterable<string>
  /** Poll interval in milliseconds. */
  pollIntervalMs?: number
}

/**
 * Watches the bsocial overlay for newly admitted root posts by polling
 * `/api/overlay/feed/head` (CloudFront-cached) instead of holding a long-lived
 * Lambda SSE stream open per tab.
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
    let pollTimer: ReturnType<typeof setInterval> | null = null

    const noteTxid = (txid: string) => {
      if (!txid || !watchingRef.current) return
      if (knownRef.current.has(txid)) return
      knownRef.current.add(txid)
      onNewRef.current(txid)
    }

    const fetchHeadTxids = async (): Promise<string[]> => {
      const response = await fetch('/api/overlay/feed/head')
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
      pollTimer = setInterval(() => {
        void pollHead()
      }, pollIntervalMs)
    }

    void start()

    return () => {
      cancelled = true
      watchingRef.current = false
      if (pollTimer) clearInterval(pollTimer)
    }
  }, [enabled, ready, pollIntervalMs])
}
