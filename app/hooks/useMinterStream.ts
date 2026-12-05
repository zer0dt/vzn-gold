'use client'

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

import {
  isOverlayStreamConnected,
  OVERLAY_TOKEN_TOPIC,
  subscribeOverlayStream,
} from '@/app/lib/overlay/browser-sse'
import { invalidatePrefetchedMinterIfMatches } from '@/app/lib/mint-prefetch'

const POLL_INTERVAL_MS = 15_000
const SSE_DEBOUNCE_MIN_MS = 250
const SSE_DEBOUNCE_JITTER_MS = 1_000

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
let unsubscribeSse: (() => void) | null = null
let sseDebounceTimer: ReturnType<typeof setTimeout> | null = null
let pendingSseOutpoint: string | null = null
let lastMintNotifiedAt = 0

function normalizeOutpoint(raw: string): string {
  return raw.trim().replace('_', '.')
}

function notifyMintListeners(outpoint: string) {
  lastMintNotifiedAt = Date.now()
  invalidatePrefetchedMinterIfMatches(outpoint)
  for (const listener of mintListeners) {
    listener(outpoint)
  }
}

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
      const outpoints = (payload.outpoints ?? []).map(normalizeOutpoint).filter(Boolean)
      const nextHead =
        typeof payload.head === 'string' && payload.head.trim()
          ? normalizeOutpoint(payload.head)
          : (outpoints[0] ?? null)

      updateSnapshot(nextHead)

      if (!seeded) {
        for (const outpoint of outpoints) knownOutpoints.add(outpoint)
        seeded = true
        return nextHead
      }

      let newestUnseen: string | null = null
      for (const outpoint of outpoints) {
        if (knownOutpoints.has(outpoint)) continue
        knownOutpoints.add(outpoint)
        if (!newestUnseen) newestUnseen = outpoint
      }
      if (newestUnseen) {
        notifyMintListeners(newestUnseen)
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

    function scheduleSseRefresh(rawData: string) {
      const normalized = normalizeOutpoint(rawData)
      if (normalized && !knownOutpoints.has(normalized)) {
        pendingSseOutpoint = normalized
      }
      if (sseDebounceTimer) return
      const delayMs = SSE_DEBOUNCE_MIN_MS + Math.floor(Math.random() * SSE_DEBOUNCE_JITTER_MS)
      sseDebounceTimer = setTimeout(() => {
        sseDebounceTimer = null
        const candidate = pendingSseOutpoint
        pendingSseOutpoint = null
        if (activeSubscribers === 0) return

        const notifiedBefore = lastMintNotifiedAt
        void pollMinterHeadNow({ refresh: false, force: true }).finally(() => {
          if (activeSubscribers === 0) return
          if (candidate && !knownOutpoints.has(candidate)) {
            knownOutpoints.add(candidate)
            if (lastMintNotifiedAt === notifiedBefore) {
              notifyMintListeners(candidate)
            }
          }
        })
      }, delayMs)
    }

    function ensurePollerStarted() {
      if (!pollTimer) {
        void pollMinterHeadNow()
        pollTimer = setInterval(() => {
          if (activeSubscribers === 0 || isOverlayStreamConnected()) return
          void pollMinterHeadNow()
        }, POLL_INTERVAL_MS)
      }

      if (!unsubscribeSse && OVERLAY_TOKEN_TOPIC) {
        unsubscribeSse = subscribeOverlayStream(OVERLAY_TOKEN_TOPIC, (data) => {
          if (activeSubscribers === 0) return
          scheduleSseRefresh(data)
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
      pendingSseOutpoint = null
      if (unsubscribeSse) {
        unsubscribeSse()
        unsubscribeSse = null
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
