import { tokenTickerBase } from '@/app/lib/formatTokenTicker'

export type NetworkStats = {
  symbol: string
  /** Tokens minted per lock from deploy inscription `lim` (e.g. BSV-20 json). */
  mintLimit: number
  mintedTokens: number
  totalTokens: number
  mintedPercentage: number
  remainingTokens: number
}

const TTL_MS = 60_000
const VERSIONED_TTL_MS = 5 * 60_000

type CacheEntry = {
  data: NetworkStats
  fetchedAt: number
  version: string | null
}

type StatsSubscriber = (data: NetworkStats) => void

let cache: CacheEntry | null = null
const inflightByKey = new Map<string, Promise<NetworkStats>>()
const subscribers = new Set<StatsSubscriber>()

function normalizeVersion(version?: string | null): string | null {
  const trimmed = version?.trim() ?? ''
  return trimmed ? trimmed : null
}

function notifySubscribers(data: NetworkStats) {
  for (const subscriber of subscribers) {
    subscriber(data)
  }
}

export function subscribeNetworkStats(listener: StatsSubscriber): () => void {
  subscribers.add(listener)
  return () => {
    subscribers.delete(listener)
  }
}

/** Synchronous read of fresh cached stats (version-matched when a head version is supplied). */
export function getCachedNetworkStats(version?: string | null): NetworkStats | null {
  if (!cache) return null
  const normalized = normalizeVersion(version)
  if (normalized) {
    if (cache.version === normalized && Date.now() - cache.fetchedAt < VERSIONED_TTL_MS) {
      return cache.data
    }
    return null
  }
  if (Date.now() - cache.fetchedAt < TTL_MS) return cache.data
  return null
}

/**
 * Optimistically bump minted supply across all mounted `useNetworkStats` subscribers
 * right after a local mint succeeds (reconciled once the new overlay head arrives).
 */
export function applyOptimisticNetworkStatsDelta(amount: number): boolean {
  if (!Number.isFinite(amount) || amount <= 0 || !cache) return false
  const current = cache.data
  const mintedTokens = Math.min(current.totalTokens, current.mintedTokens + amount)
  const remainingTokens = Math.max(current.totalTokens - mintedTokens, 0)
  const next: NetworkStats = {
    ...current,
    mintedTokens,
    remainingTokens,
    mintedPercentage:
      current.totalTokens > 0
        ? Number(((mintedTokens / current.totalTokens) * 100).toFixed(4))
        : 0,
  }
  cache = { ...cache, data: next }
  notifySubscribers(next)
  return true
}

function coerceNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return fallback
}

function coercePositiveInt(value: unknown, fallback: number): number {
  const n = coerceNumber(value, NaN)
  if (Number.isFinite(n) && n > 0) return Math.floor(n)
  return fallback
}

export function parseNetworkStatsPayload(json: unknown): NetworkStats {
  const o = json && typeof json === 'object' ? (json as Record<string, unknown>) : {}
  const sym = typeof o.symbol === 'string' ? o.symbol : ''
  return {
    symbol: tokenTickerBase(sym),
    mintLimit: coercePositiveInt(o.mintLimit, 1000),
    mintedTokens: coerceNumber(o.mintedTokens, 0),
    totalTokens: coerceNumber(o.totalTokens, 0),
    mintedPercentage: coerceNumber(o.mintedPercentage, 0),
    remainingTokens: coerceNumber(o.remainingTokens, 0),
  }
}

async function fetchFromApi(options: {
  refresh: boolean
  version: string | null
}): Promise<NetworkStats> {
  const params = new URLSearchParams()
  if (options.refresh) {
    params.set('refresh', '1')
  } else if (options.version) {
    params.set('v', options.version)
  }

  const query = params.toString()
  const res = await fetch(query ? `/api/network-stats?${query}` : '/api/network-stats', {
    cache: options.refresh || !options.version ? 'no-store' : 'default',
  })
  if (!res.ok) {
    throw new Error(`Network stats request failed: ${res.status} ${res.statusText}`)
  }
  const json: unknown = await res.json()
  return parseNetworkStatsPayload(json)
}

/**
 * Dedupes in-flight requests and caches per overlay head version (`?v=<head>`).
 * Refresh bypasses cache, invalidates the server tag, and updates the shared client cache.
 */
export async function fetchNetworkStats(options?: {
  refresh?: boolean
  version?: string | null
}): Promise<NetworkStats> {
  const refresh = options?.refresh === true
  const version = normalizeVersion(options?.version)

  if (refresh) {
    const existing = inflightByKey.get('refresh')
    if (existing) return existing

    const promise = (async () => {
      try {
        const data = await fetchFromApi({ refresh: true, version })
        cache = { data, fetchedAt: Date.now(), version }
        notifySubscribers(data)
        return data
      } finally {
        inflightByKey.delete('refresh')
      }
    })()

    inflightByKey.set('refresh', promise)
    return promise
  }

  const cached = getCachedNetworkStats(version)
  if (cached) return cached

  const activeRefresh = inflightByKey.get('refresh')
  if (activeRefresh) return activeRefresh

  const key = version ? `v:${version}` : 'latest'
  const existing = inflightByKey.get(key)
  if (existing) return existing

  const promise = (async () => {
    try {
      const data = await fetchFromApi({ refresh: false, version })
      cache = { data, fetchedAt: Date.now(), version }
      notifySubscribers(data)
      return data
    } finally {
      inflightByKey.delete(key)
    }
  })()

  inflightByKey.set(key, promise)
  return promise
}
