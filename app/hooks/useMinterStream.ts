'use client'

import { useEffect, useRef } from 'react'

const POLL_INTERVAL_MS = 15_000

type Listener = (outpoint: string) => void

const listeners = new Set<Listener>()
const knownOutpoints = new Set<string>()
let seeded = false
let inFlight = false
let pollTimer: ReturnType<typeof setInterval> | null = null

async function pollMinterHead() {
  if (inFlight || listeners.size === 0) return
  if (typeof document !== 'undefined' && document.hidden && seeded) return

  inFlight = true
  try {
    const response = await fetch('/api/overlay/minters/head')
    if (!response.ok) return
    const payload = (await response.json()) as { outpoints?: string[] }
    const outpoints = (payload.outpoints ?? []).filter(Boolean)

    if (!seeded) {
      for (const outpoint of outpoints) knownOutpoints.add(outpoint)
      seeded = true
      return
    }

    for (const outpoint of outpoints) {
      if (knownOutpoints.has(outpoint)) continue
      knownOutpoints.add(outpoint)
      for (const listener of listeners) {
        listener(outpoint)
      }
    }
  } catch {
    // ignore transient network errors
  } finally {
    inFlight = false
  }
}

function ensurePollerStarted() {
  if (pollTimer) return
  void pollMinterHead()
  pollTimer = setInterval(() => {
    void pollMinterHead()
  }, POLL_INTERVAL_MS)
}

function maybeStopPoller() {
  if (listeners.size > 0 || !pollTimer) return
  clearInterval(pollTimer)
  pollTimer = null
}

/**
 * Watches `/api/overlay/minters/head` via a single shared 15s poller per browser tab
 * (CloudFront-cached) instead of holding long-lived Lambda SSE streams open.
 * Fires `onMint` when a new outpoint is admitted so feeds can refetch lock-likes / stats.
 */
export function useMinterStream(options: {
  enabled?: boolean
  onMint?: (outpoint: string) => void
}) {
  const { enabled = true, onMint } = options
  const onMintRef = useRef(onMint)
  onMintRef.current = onMint

  useEffect(() => {
    if (!enabled) return

    const listener: Listener = (outpoint) => {
      onMintRef.current?.(outpoint)
    }

    listeners.add(listener)
    ensurePollerStarted()

    return () => {
      listeners.delete(listener)
      maybeStopPoller()
    }
  }, [enabled])
}
