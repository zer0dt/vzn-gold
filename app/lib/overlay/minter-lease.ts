/**
 * In-process minter UTXO lease & spent-tombstone registry for single-node EC2 deployments.
 *
 * Prevents concurrent lock-like mints from being handed the same minter branch while
 * a prior mint is still signing, building BEEF, or waiting for overlay/Arcade admission.
 */

export const DEFAULT_MINTER_LEASE_TTL_MS = 15_000
export const DEFAULT_MINTER_SPENT_TTL_MS = 60_000
const MAX_REGISTRY_ENTRIES = 4_096

type LeaseKind = 'leased' | 'spent'

type LeaseEntry = {
  kind: LeaseKind
  expiresAt: number
}

const globalLeaseStore = globalThis as typeof globalThis & {
  __vznMinterLeaseStore?: Map<string, LeaseEntry>
}

function getStore(): Map<string, LeaseEntry> {
  return (globalLeaseStore.__vznMinterLeaseStore ??= new Map<string, LeaseEntry>())
}

export function normalizeMinterKey(txid: string, outputIndex: number): string {
  return `${txid.trim().toLowerCase()}:${outputIndex}`
}

export function normalizeMinterKeyString(raw: string): string {
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed) return ''
  const sep = trimmed.includes(':') ? ':' : trimmed.includes('_') ? '_' : '.'
  const idx = trimmed.lastIndexOf(sep)
  if (idx <= 0) return trimmed
  return `${trimmed.slice(0, idx)}:${trimmed.slice(idx + 1)}`
}

function pruneExpired(now: number): void {
  const store = getStore()
  if (store.size === 0) return
  for (const [key, entry] of store) {
    if (entry.expiresAt <= now) {
      store.delete(key)
    }
  }
  while (store.size > MAX_REGISTRY_ENTRIES) {
    const oldest = store.keys().next().value
    if (oldest === undefined) break
    store.delete(oldest)
  }
}

export function getMinterLeaseState(key: string, now = Date.now()): LeaseKind | null {
  const normalized = normalizeMinterKeyString(key)
  if (!normalized) return null
  const store = getStore()
  const entry = store.get(normalized)
  if (!entry) return null
  if (entry.expiresAt <= now) {
    store.delete(normalized)
    return null
  }
  return entry.kind
}

export function isMinterUnavailable(key: string, now = Date.now()): boolean {
  return getMinterLeaseState(key, now) !== null
}

/**
 * Atomically acquires a short-lived lease on a minter outpoint if it is neither
 * currently leased nor tombstoned as spent.
 */
export function acquireMinterLease(
  key: string,
  ttlMs = DEFAULT_MINTER_LEASE_TTL_MS,
  now = Date.now()
): boolean {
  const normalized = normalizeMinterKeyString(key)
  if (!normalized) return false
  pruneExpired(now)
  const store = getStore()
  const existing = store.get(normalized)
  if (existing && existing.expiresAt > now) {
    return false
  }
  store.set(normalized, {
    kind: 'leased',
    expiresAt: now + Math.max(1, ttlMs),
  })
  return true
}

/**
 * Tombstones a minter outpoint as spent (e.g. immediately upon overlay admission or
 * 409/double-spend conflict) so subsequent callers skip it until overlay/SSE settles.
 */
export function markMinterSpent(
  key: string,
  ttlMs = DEFAULT_MINTER_SPENT_TTL_MS,
  now = Date.now()
): void {
  const normalized = normalizeMinterKeyString(key)
  if (!normalized) return
  pruneExpired(now)
  getStore().set(normalized, {
    kind: 'spent',
    expiresAt: now + Math.max(1, ttlMs),
  })
}

export function releaseMinterLease(key: string): void {
  const normalized = normalizeMinterKeyString(key)
  if (!normalized) return
  const store = getStore()
  const existing = store.get(normalized)
  if (existing?.kind === 'leased') {
    store.delete(normalized)
  }
}

/** Clears all leases/tombstones (intended for unit tests). */
export function resetMinterLeaseStore(): void {
  getStore().clear()
}
