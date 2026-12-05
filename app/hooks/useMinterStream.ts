'use client'

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

const POLL_INTERVAL_MS = 15_000
const SSE_DEBOUNCE_MS = 250
const ORIGIN_ID = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim() ?? ''

export type MinterHeadSnapshot = {
  head: string | null
  resolved: boolean
}

type MintListener = (outpoint: string) => void
type HeadListener = () => void

const SERVER_SNAPSHOT: MinterHeadSnapshot = { head: null, resolved: false }

const mintListeners = new Set<MintListener>()
const headListeners = new Set<HeadListener>()
const knownOutpoints = new Set<string>()

let activeSubscribers = 0
let seeded = false
let currentSnapshot: MinterHeadSnapshot = { head: null, resolved: false }
let inflightNormal: Promise<string | null> | null = null
let inflightRefresh: Promise<string | null> | null = null
let pollTimer: ReturnType<typeof setInterval> | null = null
let eventSource: EventSource | null = null
let sseConnected = false
let sseDebounceTimer: ReturnType<typeof setTimeout> | null = null

  function updateSnapshot(nextHead: string | null) {
    if (currentSnapshot.resolved && currentSnapshot.head === nextHead) return
    currentSnapshot = { head: nextHead, resolved: true }
    for (const listener of headListeners) {
      listener()
    }
  }

  function subscribeHead(listener: HeadListener) {
    headListeners.add(listener)
    return () => {
      headListeners.delete(listener)
    }
  }

  export function getMinterHeadSnapshot(): MinterHeadSnapshot {
    return currentSnapshot
  }

  async function runPoll(refresh: boolean): Promise<string | null> {
    try {
      const response = await fetch(
        refresh ? '/api/overlay/minters/head?refresh=1' : '/api/overlay/minters/head',
        { cache: refresh ? 'no-store' : 'default' }
      )
      if (!response.ok) {
        updateSnapshot(currentSnapshot.head)
        return currentSnapshot.head
      }

      const payload = (await response.json()) as { outpoints?: string[]; head?: string | null }
      const outpoints = (payload.outpoints ?? []).filter(Boolean)
      const nextHead =
        typeof payload.head === 'string' && payload.head.trim()
          ? payload.head.trim()
          : (outpoints[0] ?? null)

      updateSnapshot(nextHead)

      if (!seeded) {
        for (const outpoint of outpoints) knownOutpoints.add(outpoint)
        seeded = true
        return nextHead
      }

      for (const outpoint of outpoints) {
        if (knownOutpoints.has(outpoint)) continue
        knownOutpoints.add(outpoint)
          for (const listener of mintListeners) {
            listener(outpoint)
          }
        }

        return nextHead
      } catch {
        // ignore transient network errors, but mark resolved so callers fall back cleanly
        updateSnapshot(currentSnapshot.head)
        return currentSnapshot.head
      }
    }

/**
 * Triggers a single shared check of `/api/overlay/minters/head`.
 * Normal polls dedupe in-flight requests; `refresh: true` bypasses CloudFront's 2s cache.
 */
export function pollMinterHeadNow(options?: {
      refresh?: boolean
      force?: boolean
    }): Promise<string | null> {
      const refresh = options?.refresh === true

      if (refresh) {
        if (inflightRefresh) return inflightRefresh
        inflightRefresh = runPoll(true).finally(() => {
          inflightRefresh = null
        })
        return inflightRefresh
      }

      if (!options?.force && typeof document !== 'undefined' && document.hidden && seeded) {
        return Promise.resolve(currentSnapshot.head)
      }

      if (inflightNormal) return inflightNormal
      inflightNormal = runPoll(false).finally(() => {
        inflightNormal = null
      })
      return inflightNormal
    }

    function scheduleSseRefresh() {
      if (sseDebounceTimer) return
      sseDebounceTimer = setTimeout(() => {
        sseDebounceTimer = null
        if (activeSubscribers === 0) return
        void pollMinterHeadNow({ refresh: true, force: true })
      }, SSE_DEBOUNCE_MS)
    }

    function ensurePollerStarted() {
      if (!pollTimer) {
        void pollMinterHeadNow()
        pollTimer = setInterval(() => {
          if (activeSubscribers === 0 || sseConnected) return
          void pollMinterHeadNow()
        }, POLL_INTERVAL_MS)
      }

      if (!eventSource && ORIGIN_ID && typeof EventSource !== 'undefined') {
        const topic = `id:${ORIGIN_ID}`
        const es = new EventSource(`/api/overlay/stream?topics=${encodeURIComponent(topic)}`)
        eventSource = es

        es.onopen = () => {
          sseConnected = true
        }
        es.onerror = () => {
          sseConnected = false
        }
        es.addEventListener(topic, () => {
          if (activeSubscribers === 0) return
          scheduleSseRefresh()
        })
      }
    }

    function maybeStopPoller() {
      if (activeSubscribers > 0) return
      if (pollTimer) {
        clearInterval(pollTimer)
        pollTimer = null
      }
      if (sseDebounceTimer) {
        clearTimeout(sseDebounceTimer)
        sseDebounceTimer = null
      }
      if (eventSource) {
        eventSource.close()
        eventSource = null
        sseConnected = false
      }
    }

    /**
     * Watches token mints/lock-likes in real time via `/api/overlay/stream?topics=id:<originId>`
     * (proxied from 1sat-stack `/1sat/sse`), falling back to 15s polling of
     * `/api/overlay/minters/head` only if SSE is disconnected.
     * Exposes the latest minter `head` outpoint and fires `onMint` when a new outpoint
     * is admitted so feeds patch locked sats and stats immediately.
     */
export function useMinterStream(options?: {
      enabled?: boolean
      onMint?: (outpoint: string) => void
    }) {
      const enabled = options?.enabled ?? true
      const onMintRef = useRef(options?.onMint)

      useEffect(() => {
        onMintRef.current = options?.onMint
      }, [options?.onMint])

      const snapshot = useSyncExternalStore(
        subscribeHead,
        getMinterHeadSnapshot,
        () => SERVER_SNAPSHOT
      )

      useEffect(() => {
        if (!enabled) return

          const listener: MintListener = (outpoint) => {
            onMintRef.current?.(outpoint)
          }

          activeSubscribers += 1
          mintListeners.add(listener)
          ensurePollerStarted()

          return () => {
            activeSubscribers = Math.max(0, activeSubscribers - 1)
            mintListeners.delete(listener)
            maybeStopPoller()
          }
        }, [enabled])

      const pollNow = useCallback(
        (opts?: { refresh?: boolean }) => pollMinterHeadNow({ refresh: opts?.refresh, force: true }),
        []
      )

      return {
        head: snapshot.head,
        resolved: snapshot.resolved,
        pollNow,
      }
    }
