/**
 * Bounded LRU + single-flight in-process cache for single-EC2 Next.js deployments.
 *
 * Replaces monotonically growing `unstable_cache` epoch keys so 1,000 concurrent
 * viewers hitting the same feed page after an SSE invalidation share 1 backend query
 * and memory stays strictly bounded.
 */

export function setBoundedMapEntry<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxEntries: number
): void {
  if (map.has(key)) {
    map.delete(key)
  } else if (map.size >= maxEntries) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      map.delete(oldest)
    }
  }
  map.set(key, value)
}

type CacheEntry<T> = {
  value: T
  epoch: string
  expiresAt: number
}

export class SingleFlightCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>()
  private readonly inflight = new Map<string, Promise<T>>()
  private readonly maxEntries: number
  private readonly ttlMs: number

  constructor(options: { maxEntries: number; ttlMs: number }) {
    this.maxEntries = Math.max(1, options.maxEntries)
    this.ttlMs = Math.max(1, options.ttlMs)
  }

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }

  async getOrLoad(
    key: string,
    epoch: string,
    loader: () => Promise<T>,
    options?: { forceReload?: boolean; now?: number }
  ): Promise<T> {
    const now = options?.now ?? Date.now()
    if (!options?.forceReload) {
      const existing = this.entries.get(key)
      if (existing && existing.epoch === epoch && existing.expiresAt > now) {
        // Refresh LRU order.
        this.entries.delete(key)
        this.entries.set(key, existing)
        return existing.value
      }
    }

    const inflightKey = `${key}|${epoch}`
    const pending = this.inflight.get(inflightKey)
    if (pending) {
      return pending
    }

    const promise = loader()
      .then((value) => {
        setBoundedMapEntry(
          this.entries,
          key,
          {
            value,
            epoch,
            expiresAt: (options?.now ?? Date.now()) + this.ttlMs,
          },
          this.maxEntries
        )
        return value
      })
      .finally(() => {
        this.inflight.delete(inflightKey)
      })

    this.inflight.set(inflightKey, promise)
    return promise
  }
}
