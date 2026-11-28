/** Parallel-contract gated lock output index (same as vault unlock). */
const PARALLEL_LOCK_VOUT = 2

export type FoundLock = {
  txid: string
  vout: number
  satoshis: number
  unlockHeight: number
  spent: boolean
  spentTxid: string | null
  source: 'woc' | 'manual'
}

export type FindLocksProgressEvent = {
  type: 'progress'
  phase:
    | 'history'
    | 'txs'
    | 'locks'
    | 'spent'
    | 'done'
  message: string
  percent: number
  current?: number
  total?: number
}

export type FindLocksDoneEvent = {
  type: 'done'
  address: string
  pkhHex: string
  scannedHistory: number
  scannedCandidates: number
  locks: FoundLock[]
}

export type FindLocksErrorEvent = {
  type: 'error'
  error: string
}

export type FindLocksStreamEvent =
  | FindLocksProgressEvent
  | FindLocksDoneEvent
  | FindLocksErrorEvent

/**
 * Pull unlock height from the lock script template:
 * … OP_PUSH20 <pkh> OP_PUSH3 <lockUntilLE> …
 */
export function extractUnlockHeightFromLockScript(
  scriptHex: string,
  pkhHex: string
): number | undefined {
  const marker = `14${pkhHex.toLowerCase()}03`
  const idx = scriptHex.toLowerCase().indexOf(marker)
  if (idx < 0) return undefined
  const start = idx + marker.length
  const bytes = scriptHex.slice(start, start + 6)
  if (bytes.length < 6) return undefined
  const b0 = parseInt(bytes.slice(0, 2), 16)
  const b1 = parseInt(bytes.slice(2, 4), 16)
  const b2 = parseInt(bytes.slice(4, 6), 16)
  if ([b0, b1, b2].some((b) => Number.isNaN(b))) return undefined
  return b0 | (b1 << 8) | (b2 << 16)
}

export function scriptLocksToPkh(scriptHex: string, pkhHex: string): boolean {
  return scriptHex.toLowerCase().includes(`14${pkhHex.toLowerCase()}03`)
}

export function preferLockVout(
  candidates: Array<{ n: number; scriptHex: string; satoshis: number }>
): { n: number; scriptHex: string; satoshis: number } | null {
  if (candidates.length === 0) return null
  const preferred = candidates.find((c) => c.n === PARALLEL_LOCK_VOUT)
  return preferred ?? candidates[0]
}

export function normalizeTxidList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const txid = item.trim().toLowerCase()
    if (/^[0-9a-f]{64}$/.test(txid)) out.push(txid)
  }
  return Array.from(new Set(out))
}
