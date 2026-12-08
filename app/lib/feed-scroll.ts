'use client'

export type SavedFeedScrollState = {
  windowY: number
  containerY: number
  tab: 'new' | 'top'
  timePeriod: 'all' | '24h' | '7d' | '30d'
  savedAt: number
}

const STORAGE_KEY = 'vzn:feed-scroll-state'
const MAX_AGE_MS = 15 * 60 * 1000

let memoryState: SavedFeedScrollState | null = null
let restorePending = false
let popstateBound = false

function ensurePopstateListener() {
  if (popstateBound || typeof window === 'undefined') return
  popstateBound = true
  window.addEventListener('popstate', () => {
    restorePending = true
  })
}

export function saveFeedScrollState(state: Omit<SavedFeedScrollState, 'savedAt'>): void {
  if (typeof window === 'undefined') return
  ensurePopstateListener()
  const payload: SavedFeedScrollState = {
    ...state,
    savedAt: Date.now(),
  }
  memoryState = payload
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function markFeedRestorePending(): void {
  ensurePopstateListener()
  restorePending = true
}

export function clearFeedRestorePending(): void {
  restorePending = false
}

export function peekPendingFeedScrollState(): SavedFeedScrollState | null {
  if (typeof window === 'undefined') return null
  ensurePopstateListener()
  if (!restorePending) return null

  let candidate = memoryState
  if (!candidate) {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY)
      if (raw) {
        candidate = JSON.parse(raw) as SavedFeedScrollState
      }
    } catch {
      candidate = null
    }
  }

  if (!candidate) return null
  const hasScroll =
    (typeof candidate.windowY === 'number' && candidate.windowY > 0) ||
    (typeof candidate.containerY === 'number' && candidate.containerY > 0)
  if (!hasScroll) {
    return null
  }
  if (Date.now() - candidate.savedAt > MAX_AGE_MS) {
    return null
  }
  return candidate
}
