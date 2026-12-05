'use client'

import { useEffect, useRef } from 'react'

import {
  isOverlayStreamConnected,
  OVERLAY_POSTS_TOPIC,
  subscribeOverlayStream,
} from '@/app/lib/overlay/browser-sse'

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

const SSE_HEAD_PROBE_MIN_DELAY_MS = 200
const SSE_HEAD_PROBE_JITTER_MS = 600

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
    let unsubscribeSse: (() => void) | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let sseProbeTimer: ReturnType<typeof setTimeout> | null = null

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

    const scheduleSseHeadProbe = () => {
      if (sseProbeTimer) return
      const delayMs =
        SSE_HEAD_PROBE_MIN_DELAY_MS +
        Math.floor(Math.random() * SSE_HEAD_PROBE_JITTER_MS)
      sseProbeTimer = setTimeout(() => {
        sseProbeTimer = null
        if (!cancelled) {
          void pollHead()
        }
      }, delayMs)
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

      // tm_bsocial emits all BSocial events (replies, likes, profile updates,
      // other apps). Verify against /api/overlay/feed/head (single-flight cached)
      // so the badge only increments for actual new root posts in this feed.
      unsubscribeSse = subscribeOverlayStream(OVERLAY_POSTS_TOPIC, () => {
        if (cancelled) return
        scheduleSseHeadProbe()
      })

      document.addEventListener('visibilitychange', onVisibilityChange)

      // Gentle fallback poll when SSE is disconnected.
      pollTimer = setInterval(() => {
        if (!isOverlayStreamConnected()) {
          void pollHead()
        }
      }, pollIntervalMs)
    }

    void start()

    return () => {
      cancelled = true
      watchingRef.current = false
      if (unsubscribeSse) {
        unsubscribeSse()
        unsubscribeSse = null
      }
      if (sseProbeTimer) {
        clearTimeout(sseProbeTimer)
        sseProbeTimer = null
      }
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [enabled, ready, pollIntervalMs])
}
