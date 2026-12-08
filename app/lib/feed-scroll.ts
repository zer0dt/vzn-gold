'use client'

import {
  TOP_TIME_PERIODS,
  type MainFeedTimePeriod,
  type MainFeedType,
} from '@/app/lib/query-keys'

export type SavedFeedScrollState = {
  windowY: number
  containerY: number
  tab: MainFeedType
  timePeriod: MainFeedTimePeriod
  savedAt: number
}

const STORAGE_KEY = 'vzn:feed-scroll-state'
const MAX_AGE_MS = 15 * 60 * 1000

let memoryState: SavedFeedScrollState | null = null
let restorePending = false
let popstateBound = false

function isValidTab(value: unknown): value is MainFeedType {
  return value === 'new' || value === 'top'
}

function normalizeTimePeriod(value: unknown): MainFeedTimePeriod {
  if (typeof value === 'string' && TOP_TIME_PERIODS.includes(value as MainFeedTimePeriod)) {
    return value as MainFeedTimePeriod
  }
  return 'all'
}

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
    windowY: Number.isFinite(state.windowY) && state.windowY > 0 ? state.windowY : 0,
    containerY: Number.isFinite(state.containerY) && state.containerY > 0 ? state.containerY : 0,
    tab: isValidTab(state.tab) ? state.tab : 'new',
    timePeriod: normalizeTimePeriod(state.timePeriod),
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

  if (!candidate || typeof candidate.savedAt !== 'number') return null
  if (Date.now() - candidate.savedAt > MAX_AGE_MS) {
    return null
  }

  return {
    windowY: typeof candidate.windowY === 'number' && candidate.windowY > 0 ? candidate.windowY : 0,
    containerY:
      typeof candidate.containerY === 'number' && candidate.containerY > 0
        ? candidate.containerY
        : 0,
    tab: isValidTab(candidate.tab) ? candidate.tab : 'new',
    timePeriod: normalizeTimePeriod(candidate.timePeriod),
    savedAt: candidate.savedAt,
  }
}
