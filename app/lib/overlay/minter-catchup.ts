import { buildCachedBeefFromRawTx, getRawTransactionHexForTxid } from '@/app/lib/beef-cache'
import { isBsv21MinterPoolOp } from '@/app/lib/bsv21-minter-pool'
import {
  buildMinterTree,
  fetchBsv21MinterHistory,
  type OverlayMinterHistoryRow,
} from '@/app/lib/overlay/bsv21-minter-tree'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'
import { submitBeefToOverlay } from '@/app/lib/overlay-submit'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'

const WOC_UTXOS_SPENT = 'https://api.whatsonchain.com/v1/bsv/main/utxos/spent'
const WOC_TX_HASH_BASE = 'https://api.whatsonchain.com/v1/bsv/main/tx/hash'
/** WOC rejects bulk spent lookups above 20 outpoints. */
const WOC_SPENT_BATCH = 20

export type CatchupLogEvent = {
  at: string
  level: 'info' | 'warn' | 'error'
  phase: string
  message: string
  data?: Record<string, unknown>
}

export type CatchupLogger = (event: CatchupLogEvent) => void

export type MinterCatchupOptions = {
  originId: string
  maxRounds: number
  dryRun: boolean
  /** Bearer token sent to 1sat-stack POST /1sat/bsv21/:tokenId/repair (falls back to env). */
  overlayAdminToken?: string
  log: CatchupLogger
}

export type LineageConflict = {
  kind: 'spend-mismatch' | 'ghost-spend' | 'orphan-ghost'
  parentOutpoint: string | null
  overlaySpendTxid: string
  chainSpendTxid: string | null
  evictingTxids: string[]
  action: 'evict-and-relink' | 'evict-and-resubmit' | 'evict-and-clear' | 'evict-orphan'
}

export type OverlayRepairResponse = {
  evictedOutputs: number
  evictedTokenOutputs: number
  evictedLockLikes: number
  evictedEvents: number
  evictedAppliedTxs: number
  clearedParentSpends: number
  updatedSpends: number
  resetAppliedTxs: number
}

export type LineageReport = {
  checkedSpentOutputs: number
  conflicts: LineageConflict[]
  evictTxids: string[]
  relinkedSpends: Array<{ outpoint: string; spendTxid: string | null }>
  orphanedOnChainTxids: string[]
  applied: boolean
  repairResponse?: OverlayRepairResponse
}

export type MintAudit = {
  mintCount: number
  liveOutputCount: number
  totalSupply: string
  liveMinterTokens: string
  /** User reward outputs (vout >= 2, op=transfer) created by canonical mint txs. */
  mintRewardOutputs: number
  mintRewardTokens: string
  /** Unspent addressed transfer outputs across all wallets (matches Network Stats). */
  circulatingOutputs: number
  circulatingTokens: string
  burnedTokens: string
  /** Minter-contract txs in overlay history not reachable from genesis root. */
  disconnectedMinterTxids: string[]
  /** Normal user-to-user wallet transfer txs (not minter contracts). */
  secondaryTransferTxCount: number
  supplyBalanced: boolean
  incomplete: Array<{ txid: string; parentOutputId: string; minterChildren: number; rewardOutputs: number }>
}

export type MinterCatchupResult = {
  originId: string
  dryRun: boolean
  rounds: number
  submitted: number
  failed: number
  stoppedBecause: 'frontier-unspent' | 'no-progress' | 'max-rounds' | 'dry-run'
  failures: Array<{ txid: string; parent: string; reason: string }>
  lineage?: LineageReport
  repaired?: number
  audit?: MintAudit
}

type Outpoint = { txid: string; vout: number }

type OverlayEventRow = {
  txid?: string
  vout?: number
  outputIndex?: number
  outpoint?: string
  spend?: unknown
  spent?: unknown
  spendTxid?: unknown
  spentTxid?: unknown
  data?: { bsv21?: { address?: string; amt?: string; op?: string; id?: string } }
}

type HistoryMinterOutput = {
  id: string
  txid: string
  vout: number
  amount: string
  spendTxid: string | null
}

type WocSpentRow = {
  utxo?: Outpoint
  spentIn?: { txid?: string; vin?: number; status?: string } | null
  error?: string
}

type SteakTopic = { outputsToAdmit: number[]; coinsRemoved: number[] }

type RawSteakTopic = {
  outputsToAdmit?: number[] | null
  OutputsToAdmit?: number[] | null
  coinsRemoved?: number[] | null
  CoinsRemoved?: number[] | null
}

function outpointOf(row: OverlayEventRow): Outpoint | null {
  const vout = row.vout ?? row.outputIndex
  if (row.txid && Number.isInteger(vout)) return { txid: row.txid.toLowerCase(), vout: vout as number }
  if (!row.outpoint) return null
  const separator = row.outpoint.includes('_') ? '_' : '.'
  const index = row.outpoint.lastIndexOf(separator)
  const parsed = Number(row.outpoint.slice(index + 1))
  return index > 0 && Number.isInteger(parsed)
    ? { txid: row.outpoint.slice(0, index).toLowerCase(), vout: parsed }
    : null
}

function txidFromSpend(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim().toLowerCase()
  if (!value || typeof value !== 'object') return null

  const record = value as Record<string, unknown>
  for (const key of ['txid', 'txId', 'transactionId', 'spendingTxid']) {
    const candidate = record[key]
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().toLowerCase()
  }
  return null
}

function isMinterRow(row: OverlayEventRow, originId: string): Outpoint | null {
  const outpoint = outpointOf(row)
  const bsv21 = row.data?.bsv21
  if (
    !outpoint ||
    !bsv21 ||
    (outpoint.vout !== 0 && outpoint.vout !== 1) ||
    !isBsv21MinterPoolOp(bsv21.op) ||
    bsv21.id !== originId ||
    bsv21.address ||
    typeof bsv21.amt !== 'string'
  ) {
    return null
  }
  return outpoint
}

function extractHistoryMinters(rows: OverlayMinterHistoryRow[], originId: string): Map<string, HistoryMinterOutput> {
  const map = new Map<string, HistoryMinterOutput>()
  for (const row of rows) {
    const outpoint = isMinterRow(row, originId)
    const amt = row.data?.bsv21?.amt
    if (!outpoint || !amt || !/^[0-9]+$/.test(amt)) continue
    const id = `${outpoint.txid}_${outpoint.vout}`
    map.set(id, {
      id,
      txid: outpoint.txid,
      vout: outpoint.vout,
      amount: amt,
      spendTxid:
        txidFromSpend(row.spendTxid) ??
        txidFromSpend(row.spentTxid) ??
        txidFromSpend(row.spend) ??
        txidFromSpend(row.spent),
    })
  }
  return map
}

type PayeeSummary = {
  count: number
  tokens: bigint
  unspentCount: number
  unspentTokens: bigint
}

/**
 * Extract addressed transfer outputs (user mint rewards + secondary wallet transfers).
 * Explicitly excludes `deploy+mint` / `deploy+auth` genesis funding outputs, which hold
 * the full 21B initial supply before the launch tx moves it into the minter contract.
 */
function extractPayeesByTxid(
  rows: OverlayMinterHistoryRow[],
  originId: string
): Map<string, PayeeSummary> {
  const byTxid = new Map<string, PayeeSummary>()
  for (const row of rows) {
    const outpoint = outpointOf(row)
    const bsv21 = row.data?.bsv21
    if (
      !outpoint ||
      !bsv21?.address ||
      bsv21.id !== originId ||
      bsv21.op?.toLowerCase() !== 'transfer' ||
      !/^[0-9]+$/.test(bsv21.amt ?? '')
    ) {
      continue
    }
    const amt = BigInt(bsv21.amt as string)
    const spendTxid =
      txidFromSpend(row.spendTxid) ??
      txidFromSpend(row.spentTxid) ??
      txidFromSpend(row.spend) ??
      txidFromSpend(row.spent)
    const existing = byTxid.get(outpoint.txid) ?? {
      count: 0,
      tokens: BigInt(0),
      unspentCount: 0,
      unspentTokens: BigInt(0),
    }
    existing.count += 1
    existing.tokens += amt
    if (!spendTxid) {
      existing.unspentCount += 1
      existing.unspentTokens += amt
    }
    byTxid.set(outpoint.txid, existing)
  }
  return byTxid
}

async function fetchLiveMinterOutpoints(originId: string): Promise<Outpoint[]> {
  const stackUrl = getOneSatStackUrl()
  const live = new Map<string, Outpoint>()
  let from: string | null = null

  for (let page = 0; page < 50; page += 1) {
    const url = new URL(`${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/unspent`)
    url.searchParams.set('limit', '1000')
    if (from) url.searchParams.set('from', from)

    const response = await fetch(url, {
      method: 'GET',
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
      cache: 'no-store',
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`Overlay unspent lookup failed (${response.status}): ${text.slice(0, 300)}`)
    }
    const rows = JSON.parse(text) as Array<OverlayEventRow & { score?: number | string }>
    for (const row of rows) {
      const outpoint = isMinterRow(row, originId)
      if (outpoint) live.set(`${outpoint.txid}_${outpoint.vout}`, outpoint)
    }
    if (rows.length < 1000) break
    const next = rows.at(-1)?.score
    if (next === undefined || String(next) === from) break
    from = String(next)
  }

  return [...live.values()]
}

async function queryWocSpends(
  outpoints: Outpoint[]
): Promise<Map<string, { spender: string | null; status: string | null }>> {
  const result = new Map<string, { spender: string | null; status: string | null }>()
  for (let i = 0; i < outpoints.length; i += WOC_SPENT_BATCH) {
    const batch = outpoints.slice(i, i + WOC_SPENT_BATCH)
    const response = await fetchWhatsOnChain(WOC_UTXOS_SPENT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utxos: batch }),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(`WhatsOnChain utxos/spent failed (${response.status}): ${text.slice(0, 300)}`)
    }
    for (const row of JSON.parse(text) as WocSpentRow[]) {
      if (!row.utxo) continue
      const key = `${row.utxo.txid.toLowerCase()}_${row.utxo.vout}`
      const spender = row.spentIn?.txid?.trim().toLowerCase()
      if (spender && /^[0-9a-f]{64}$/.test(spender)) {
        result.set(key, { spender, status: row.spentIn?.status ?? 'unknown' })
      } else {
        result.set(key, { spender: null, status: null })
      }
    }
  }
  return result
}

async function findSpends(
  outpoints: Outpoint[]
): Promise<Array<{ parent: Outpoint; spender: string; status: string }>> {
  const byOutpoint = await queryWocSpends(outpoints)
  const spends: Array<{ parent: Outpoint; spender: string; status: string }> = []
  for (const parent of outpoints) {
    const entry = byOutpoint.get(`${parent.txid.toLowerCase()}_${parent.vout}`)
    if (entry?.spender) {
      spends.push({ parent, spender: entry.spender, status: entry.status ?? 'unknown' })
    }
  }
  return spends
}

async function checkTxExistsOnChain(
  txid: string,
  cache: Map<string, 'found' | 'not-found' | 'error'>
): Promise<'found' | 'not-found' | 'error'> {
  const key = txid.toLowerCase()
  const cached = cache.get(key)
  if (cached) return cached

  try {
    const response = await fetchWhatsOnChain(`${WOC_TX_HASH_BASE}/${key}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
    const status = response.status === 404 ? 'not-found' : response.ok ? 'found' : 'error'
    cache.set(key, status)
    return status
  } catch {
    cache.set(key, 'error')
    return 'error'
  }
}

async function callOverlayRepair(
  originId: string,
  body: {
    evictTxids?: string[]
    setSpends?: Array<{ outpoint: string; spendTxid: string | null }>
    resetAppliedTxids?: string[]
  },
  adminToken?: string
): Promise<OverlayRepairResponse> {
  const token = (
    adminToken ||
    process.env.OVERLAY_ADMIN_TOKEN ||
    process.env.BACKFILL_SECRET ||
    ''
  ).trim()
  if (!token) {
    throw new Error(
      'No overlay admin token available (set OVERLAY_ADMIN_TOKEN or BACKFILL_SECRET to match 1sat-stack overlay.routes.admin_bearer_token)'
    )
  }

  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/repair`
  const response = await fetch(url, {
    method: 'POST',
    headers: overlayUpstreamHeaders(stackUrl, {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
    }),
    body: JSON.stringify(body),
    cache: 'no-store',
  })

  const text = await response.text()
  if (!response.ok) {
    throw new Error(`Overlay repair failed (${response.status}): ${text.slice(0, 300)}`)
  }
  return JSON.parse(text) as OverlayRepairResponse
}

/** Collect seedTxid plus any minter transactions descending from its outputs in overlay history. */
function collectDescendantTxids(
  seedTxid: string,
  allMinters: Map<string, HistoryMinterOutput>
): string[] {
  const byTxid = new Map<string, HistoryMinterOutput[]>()
  for (const out of allMinters.values()) {
    const list = byTxid.get(out.txid) ?? []
    list.push(out)
    byTxid.set(out.txid, list)
  }

  const collected = new Set<string>()
  const queue = [seedTxid.toLowerCase()]
  while (queue.length > 0) {
    const current = queue.shift()!
    if (collected.has(current)) continue
    collected.add(current)
    for (const out of byTxid.get(current) ?? []) {
      if (out.spendTxid && !collected.has(out.spendTxid)) {
        queue.push(out.spendTxid)
      }
    }
  }
  return [...collected]
}

/**
 * Verify every spent minter output and disconnected transaction in overlay history against
 * WhatsOnChain. Detects:
 *  - Stale / conflicted spends (overlay spendTxid != canonical on-chain spendTxid)
 *  - Ghost spends (overlay marks output spent by a tx that is 404 on-chain)
 *  - Orphaned ghost txs unreachable from genesis (404 on-chain)
 *
 * When dryRun=false, applies the repair atomically via 1sat-stack POST /1sat/bsv21/:tokenId/repair.
 */
async function verifyAndRepairLineage(options: {
  originId: string
  dryRun: boolean
  overlayAdminToken?: string
  emit: (level: CatchupLogEvent['level'], phase: string, message: string, data?: Record<string, unknown>) => void
}): Promise<{ report: LineageReport; resetAppliedTxids: string[] }> {
  const { originId, dryRun, overlayAdminToken, emit } = options
  const originTxid = (originId.includes('_') ? originId.split('_')[0] : originId).toLowerCase()

  const history = await fetchBsv21MinterHistory(originId)
  const allMinters = extractHistoryMinters(history, originId)
  const payeesByTxid = extractPayeesByTxid(history, originId)
  const txExistsCache = new Map<string, 'found' | 'not-found' | 'error'>()

  const spentMinters = [...allMinters.values()].filter((m) => m.spendTxid !== null)
  emit('info', 'lineage', `Verifying ${spentMinters.length} spent minter output(s) against WhatsOnChain`, {
    spentOutputs: spentMinters.length,
    totalMinterOutputs: allMinters.size,
  })

  const chainSpends = await queryWocSpends(
    spentMinters.map((m) => ({ txid: m.txid, vout: m.vout }))
  )

  const conflicts: LineageConflict[] = []
  const evictSet = new Set<string>()
  const relinkMap = new Map<string, string | null>()
  const resetAppliedSet = new Set<string>()

  const isTxCompletelyIndexed = (txid: string): boolean => {
    const key = txid.toLowerCase()
    const hasChild0 = allMinters.has(`${key}_0`)
    const hasChild1 = allMinters.has(`${key}_1`)
    const hasReward = (payeesByTxid.get(key)?.count ?? 0) > 0
    return hasChild0 && hasChild1 && hasReward
  }

  for (const output of spentMinters) {
    const overlaySpend = output.spendTxid!.toLowerCase()
    const chainEntry = chainSpends.get(output.id)
    const chainSpend = chainEntry?.spender ?? null

    if (chainSpend === overlaySpend) continue

    if (chainSpend !== null && chainSpend !== overlaySpend) {
      // Competing spend conflict: chain says chainSpend won; overlay still points to overlaySpend.
      const candidates = collectDescendantTxids(overlaySpend, allMinters)
      const evicting: string[] = []
      for (const candidate of candidates) {
        if (candidate === chainSpend) continue
        const onChain = await checkTxExistsOnChain(candidate, txExistsCache)
        if (onChain === 'not-found' || candidate === overlaySpend) {
          evicting.push(candidate)
          evictSet.add(candidate)
        }
      }

      const chainComplete = isTxCompletelyIndexed(chainSpend)
      if (chainComplete) {
        relinkMap.set(output.id, chainSpend)
      } else {
        // Leave parent unspent so the frontier catch-up loop submits chainSpend cleanly.
        relinkMap.set(output.id, null)
        if (allMinters.has(`${chainSpend}_0`) || allMinters.has(`${chainSpend}_1`) || payeesByTxid.has(chainSpend)) {
          resetAppliedSet.add(chainSpend)
        }
      }

      const conflict: LineageConflict = {
        kind: 'spend-mismatch',
        parentOutpoint: output.id,
        overlaySpendTxid: overlaySpend,
        chainSpendTxid: chainSpend,
        evictingTxids: evicting,
        action: chainComplete ? 'evict-and-relink' : 'evict-and-resubmit',
      }
      conflicts.push(conflict)
      emit(
        'warn',
        'lineage',
        `Conflict on ${output.id}: overlay has ${overlaySpend.slice(0, 10)}…, chain has ${chainSpend.slice(0, 10)}… (${conflict.action})`,
        conflict as unknown as Record<string, unknown>
      )
      continue
    }

    // chainSpend === null: WhatsOnChain says this outpoint is unspent, but overlay marks it spent.
    const onChain = await checkTxExistsOnChain(overlaySpend, txExistsCache)
    if (onChain === 'not-found') {
      const candidates = collectDescendantTxids(overlaySpend, allMinters)
      const evicting: string[] = []
      for (const candidate of candidates) {
        const status = await checkTxExistsOnChain(candidate, txExistsCache)
        if (status === 'not-found') {
          evicting.push(candidate)
          evictSet.add(candidate)
        }
      }
      relinkMap.set(output.id, null)

      const conflict: LineageConflict = {
        kind: 'ghost-spend',
        parentOutpoint: output.id,
        overlaySpendTxid: overlaySpend,
        chainSpendTxid: null,
        evictingTxids: evicting,
        action: 'evict-and-clear',
      }
      conflicts.push(conflict)
      emit(
        'warn',
        'lineage',
        `Ghost spend on ${output.id}: ${overlaySpend.slice(0, 10)}… is 404 on-chain (${conflict.action})`,
        conflict as unknown as Record<string, unknown>
      )
    } else if (onChain === 'found') {
      emit(
        'warn',
        'lineage',
        `Outpoint ${output.id} looks unspent in WOC utxos/spent but ${overlaySpend.slice(0, 10)}… exists on-chain; leaving untouched`
      )
    }
  }

  // Simulate post-repair tree to spot any remaining disconnected/orphaned transactions in history.
  const simulatedHistory: OverlayMinterHistoryRow[] = []
  for (const row of history) {
    const op = outpointOf(row)
    if (!op) continue
    if (evictSet.has(op.txid)) continue
    const key = `${op.txid}_${op.vout}`
    if (relinkMap.has(key)) {
      const nextSpend = relinkMap.get(key) ?? null
      simulatedHistory.push({
        ...row,
        spend: nextSpend,
        spent: nextSpend,
        spendTxid: nextSpend,
        spentTxid: nextSpend,
      })
    } else {
      simulatedHistory.push(row)
    }
  }

  const simulatedTree = buildMinterTree(originId, simulatedHistory)
  const reachableTxids = new Set<string>([
    originTxid,
    ...simulatedTree.transactions.map((t) => t.txid.toLowerCase()),
    ...simulatedTree.outputs.map((o) => o.txid.toLowerCase()),
  ])

  const disconnectedMinterSet = new Set<string>()
  const disconnectedOtherSet = new Set<string>()
  for (const row of simulatedHistory) {
    const op = outpointOf(row)
    if (!op) continue
    const bsv21 = row.data?.bsv21
    if (!bsv21 || bsv21.id !== originId) continue
    if (reachableTxids.has(op.txid) || evictSet.has(op.txid)) continue
    if (isMinterRow(row, originId)) {
      disconnectedMinterSet.add(op.txid)
    } else if (bsv21.op?.toLowerCase() === 'transfer') {
      disconnectedOtherSet.add(op.txid)
    }
  }

  const orphanedOnChainTxids: string[] = []
  for (const txid of disconnectedMinterSet) {
    const status = await checkTxExistsOnChain(txid, txExistsCache)
    if (status === 'not-found') {
      evictSet.add(txid)
      const conflict: LineageConflict = {
        kind: 'orphan-ghost',
        parentOutpoint: null,
        overlaySpendTxid: txid,
        chainSpendTxid: null,
        evictingTxids: [txid],
        action: 'evict-orphan',
      }
      conflicts.push(conflict)
      emit('warn', 'lineage', `Orphaned ghost minter tx ${txid.slice(0, 10)}… is 404 on-chain (evict-orphan)`, {
        txid,
      })
    } else if (status === 'found') {
      orphanedOnChainTxids.push(txid)
      emit(
        'warn',
        'lineage',
        `Disconnected on-chain minter tx ${txid.slice(0, 10)}… is not reachable from genesis (ancestor may be unindexed)`,
        { txid }
      )
    }
  }

  // Also check any non-minter transfer txs not in the mint tree: if 404 on-chain they are ghost
  // rewards to evict; if 200 on-chain they are normal secondary user wallet transfers.
  for (const txid of disconnectedOtherSet) {
    if (disconnectedMinterSet.has(txid)) continue
    const status = await checkTxExistsOnChain(txid, txExistsCache)
    if (status === 'not-found') {
      evictSet.add(txid)
      const conflict: LineageConflict = {
        kind: 'orphan-ghost',
        parentOutpoint: null,
        overlaySpendTxid: txid,
        chainSpendTxid: null,
        evictingTxids: [txid],
        action: 'evict-orphan',
      }
      conflicts.push(conflict)
      emit('warn', 'lineage', `Orphaned ghost transfer tx ${txid.slice(0, 10)}… is 404 on-chain (evict-orphan)`, {
        txid,
      })
    }
  }

  const evictTxids = [...evictSet]
  const relinkedSpends = [...relinkMap.entries()].map(([outpoint, spendTxid]) => ({
    outpoint,
    spendTxid,
  }))
  const resetAppliedTxids = [...resetAppliedSet]

  const report: LineageReport = {
    checkedSpentOutputs: spentMinters.length,
    conflicts,
    evictTxids,
    relinkedSpends,
    orphanedOnChainTxids,
    applied: false,
  }

  const hasRepairWork =
    evictTxids.length > 0 || relinkedSpends.length > 0 || resetAppliedTxids.length > 0

  if (!hasRepairWork) {
    emit('info', 'lineage', `Lineage clean across ${spentMinters.length} spent minter output(s)`)
    return { report, resetAppliedTxids }
  }

  if (dryRun) {
    emit(
      'warn',
      'lineage',
      `Dry run: would evict ${evictTxids.length} ghost tx(s) and update ${relinkedSpends.length} parent spend link(s)`,
      { evictTxids, relinkedSpends, resetAppliedTxids }
    )
    return { report, resetAppliedTxids }
  }

  emit(
    'info',
    'lineage-repair',
    `Repairing overlay lineage: evicting ${evictTxids.length} tx(s), updating ${relinkedSpends.length} parent spend(s)`,
    { evictTxids, relinkedSpends, resetAppliedTxids }
  )
  const repairResponse = await callOverlayRepair(
    originId,
    {
      evictTxids,
      setSpends: relinkedSpends,
      resetAppliedTxids,
    },
    overlayAdminToken
  )
  report.applied = true
  report.repairResponse = repairResponse
  emit(
    'info',
    'lineage-repair',
    `Overlay repaired: evicted ${repairResponse.evictedOutputs} output(s), ${repairResponse.evictedTokenOutputs} token output(s), ${repairResponse.evictedLockLikes} lock-like(s); updated ${repairResponse.updatedSpends} parent spend(s)`,
    repairResponse as unknown as Record<string, unknown>
  )

  return { report, resetAppliedTxids }
}

/** The Go overlay serializes steak fields in PascalCase; the TS overlay uses camelCase. */
function steakSummary(overlay: unknown, topic: string): SteakTopic | null {
  if (!overlay || typeof overlay !== 'object') return null
  const raw = (overlay as { steak?: Record<string, RawSteakTopic> }).steak?.[topic]
  if (!raw) return null
  return {
    outputsToAdmit: raw.outputsToAdmit ?? raw.OutputsToAdmit ?? [],
    coinsRemoved: raw.coinsRemoved ?? raw.CoinsRemoved ?? [],
  }
}

async function submitSpender(originId: string, spender: string, parentTxid: string) {
  const topic = `tm_${originId}`
  const rawtx = await getRawTransactionHexForTxid(spender)
  const { beefBytes, txid, timings } = await buildCachedBeefFromRawTx(rawtx, {
    overlayBsv21Parent: { originId, txid: parentTxid },
  })
  const result = await submitBeefToOverlay({ bytes: beefBytes, txid }, [topic])
  if (!result.ok) {
    throw new Error(`overlay ${result.status}: ${JSON.stringify(result.overlay).slice(0, 300)}`)
  }
  const steak = steakSummary(result.overlay, topic)
  return {
    txid,
    admitted: steak?.outputsToAdmit ?? [],
    coinsRemoved: steak?.coinsRemoved ?? [],
    beefBytes: beefBytes.length,
    overlayParentBeef: timings.overlayParentBeefSource,
    submitMs: result.elapsedMs,
  }
}

/** The overlay answers an already-applied tx with an empty steak, so zero means "already indexed". */
function describeAdmitted(admitted: number[]): string {
  return admitted.length > 0
    ? `admitted output(s) ${admitted.join(', ')}`
    : 'already indexed (overlay skipped duplicate)'
}

/**
 * A lock-like spends one minter and creates two minters (vout 0 & 1, holding the remaining
 * contract supply) plus one addressed user reward transfer (1,000 tokens).
 *
 * Supply conservation invariants:
 *   1. liveOutputCount === mintCount + 1 (genesis launch seeds 1 minter, each mint adds +1 net)
 *   2. mintRewardOutputs === mintCount (one user reward per canonical mint; excludes deploy+mint)
 *   3. liveMinterTokens + mintRewardTokens === totalSupply
 *   4. circulatingTokens (all unspent addressed transfers) + burnedTokens === mintRewardTokens
 *      (holds even after users transfer/split/consolidate tokens between wallets)
 */
async function auditMints(originId: string): Promise<MintAudit> {
  const originTxid = (originId.includes('_') ? originId.split('_')[0] : originId).toLowerCase()
  const history = await fetchBsv21MinterHistory(originId)
  const tree = buildMinterTree(originId, history)
  const payeesByTxid = extractPayeesByTxid(history, originId)

  const mints = tree.transactions.filter((tx) => tx.kind === 'mint')
  const mintTxidSet = new Set(mints.map((tx) => tx.txid.toLowerCase()))
  const reachableTxids = new Set<string>([
    originTxid,
    ...tree.transactions.map((tx) => tx.txid.toLowerCase()),
    ...tree.outputs.map((out) => out.txid.toLowerCase()),
  ])

  let mintRewardOutputs = 0
  let mintRewardTokens = BigInt(0)
  let circulatingOutputs = 0
  let circulatingTokens = BigInt(0)
  let secondaryTransferTxCount = 0

  for (const [txid, info] of payeesByTxid.entries()) {
    circulatingOutputs += info.unspentCount
    circulatingTokens += info.unspentTokens
    if (mintTxidSet.has(txid)) {
      mintRewardOutputs += info.count
      mintRewardTokens += info.tokens
    } else if (txid !== originTxid) {
      secondaryTransferTxCount += 1
    }
  }

  let burnedTokens = BigInt(0)
  const disconnectedMinterSet = new Set<string>()
  for (const row of history) {
    const op = outpointOf(row)
    if (!op) continue
    const bsv21 = row.data?.bsv21
    if (!bsv21 || bsv21.id !== originId) continue
    if (bsv21.op?.toLowerCase() === 'burn' && /^[0-9]+$/.test(bsv21.amt ?? '')) {
      burnedTokens += BigInt(bsv21.amt as string)
    }
    if (isMinterRow(row, originId) && !reachableTxids.has(op.txid)) {
      disconnectedMinterSet.add(op.txid)
    }
  }

  const rootOutput = tree.outputs.find((out) => out.id === tree.rootId)
  const totalSupply = rootOutput ? BigInt(rootOutput.amount) : BigInt(0)
  const liveMinterTokens = tree.outputs
    .filter((out) => out.status === 'live')
    .reduce((sum, out) => sum + BigInt(out.amount), BigInt(0))

  const incomplete = mints
    .map((tx) => ({
      txid: tx.txid,
      parentOutputId: tx.parentOutputId ?? '',
      minterChildren: tx.childOutputIds.length,
      rewardOutputs: payeesByTxid.get(tx.txid.toLowerCase())?.count ?? 0,
    }))
    .filter((mint) => mint.minterChildren !== 2 || mint.rewardOutputs === 0)

  const supplyBalanced =
    totalSupply > BigInt(0) &&
    tree.stats.liveOutputCount === mints.length + 1 &&
    mintRewardOutputs === mints.length &&
    liveMinterTokens + mintRewardTokens === totalSupply &&
    circulatingTokens + burnedTokens === mintRewardTokens &&
    disconnectedMinterSet.size === 0 &&
    incomplete.length === 0

  return {
    mintCount: mints.length,
    liveOutputCount: tree.stats.liveOutputCount,
    totalSupply: totalSupply.toString(),
    liveMinterTokens: liveMinterTokens.toString(),
    mintRewardOutputs,
    mintRewardTokens: mintRewardTokens.toString(),
    circulatingOutputs,
    circulatingTokens: circulatingTokens.toString(),
    burnedTokens: burnedTokens.toString(),
    disconnectedMinterTxids: [...disconnectedMinterSet],
    secondaryTransferTxCount,
    supplyBalanced,
    incomplete,
  }
}

function auditMessage(audit: MintAudit): string {
  const parts = [
    `${audit.mintCount} mints`,
    `${audit.liveOutputCount} live minters (${Number(audit.liveMinterTokens).toLocaleString()} in contracts)`,
    `${audit.mintRewardOutputs} user rewards (${Number(audit.mintRewardTokens).toLocaleString()} minted)`,
    `${Number(audit.circulatingTokens).toLocaleString()} circulating across ${audit.circulatingOutputs} wallet UTXO(s)`,
  ]
  const issues: string[] = []
  if (audit.liveOutputCount !== audit.mintCount + 1) {
    issues.push(`live minters ${audit.liveOutputCount} != expected ${audit.mintCount + 1}`)
  }
  if (audit.incomplete.length > 0) {
    issues.push(`${audit.incomplete.length} mint(s) partly indexed`)
  }
  if (audit.disconnectedMinterTxids.length > 0) {
    issues.push(`${audit.disconnectedMinterTxids.length} disconnected minter tx(s)`)
  }
  if (BigInt(audit.liveMinterTokens) + BigInt(audit.mintRewardTokens) !== BigInt(audit.totalSupply)) {
    issues.push('contract balance + minted rewards != total supply')
  }
  if (BigInt(audit.circulatingTokens) + BigInt(audit.burnedTokens) !== BigInt(audit.mintRewardTokens)) {
    issues.push(
      `circulating (${audit.circulatingTokens}) != minted rewards (${audit.mintRewardTokens})`
    )
  }
  return issues.length > 0
    ? `${parts.join(' · ')}; ${issues.join('; ')}`
    : `${parts.join(' · ')}; lineage & supply balanced`
}

/**
 * 1. Verifies the existing mint lineage in overlay history against WhatsOnChain and repairs
 *    any ghost/conflicted spends or disconnected subtrees via 1sat-stack `/repair`.
 * 2. Walks the live minter frontier forward against WhatsOnChain and submits any missing
 *    on-chain spending transactions as BEEF.
 * 3. Audits the final tree for completeness, supply balance, and partly indexed mints.
 */
export async function catchUpMinterFrontier(options: MinterCatchupOptions): Promise<MinterCatchupResult> {
  const { originId, maxRounds, dryRun, overlayAdminToken, log } = options
  const topic = `tm_${originId}`
  const emit = (level: CatchupLogEvent['level'], phase: string, message: string, data?: Record<string, unknown>) =>
    log({ at: new Date().toISOString(), level, phase, message, data })

  const failures: MinterCatchupResult['failures'] = []
  const gaveUp = new Set<string>()
  let submitted = 0
  let rounds = 0
  let stoppedBecause: MinterCatchupResult['stoppedBecause'] = 'max-rounds'
  let lineage: LineageReport | undefined

  emit('info', 'start', `Catching up ${topic}`, { overlay: getOneSatStackUrl(), maxRounds, dryRun })

  // Phase 1: Verify and repair lineage conflicts (ghost spends, competing spends, orphans).
  try {
    const lineageOutcome = await verifyAndRepairLineage({
      originId,
      dryRun,
      overlayAdminToken,
      emit,
    })
    lineage = lineageOutcome.report
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    failures.push({ txid: originId, parent: 'lineage-repair', reason })
    emit('error', 'lineage-repair', `Lineage repair failed: ${reason}`)
  }

  // Phase 2: Walk the live minter frontier forward against WhatsOnChain.
  while (rounds < maxRounds) {
    rounds += 1
    const frontier = await fetchLiveMinterOutpoints(originId)
    emit('info', 'frontier', `Round ${rounds}: overlay has ${frontier.length} live minter outputs`, {
      round: rounds,
      live: frontier.length,
    })

    const spends = (await findSpends(frontier)).filter((spend) => !gaveUp.has(spend.spender))
    const bySpender = new Map<string, (typeof spends)[number]>()
    for (const spend of spends) if (!bySpender.has(spend.spender)) bySpender.set(spend.spender, spend)

    emit('info', 'spends', `Round ${rounds}: ${bySpender.size} of those are spent on chain`, {
      round: rounds,
      spent: bySpender.size,
      unspent: frontier.length - spends.length,
    })

    if (bySpender.size === 0) {
      stoppedBecause = dryRun && lineage && lineage.conflicts.length > 0 ? 'dry-run' : 'frontier-unspent'
      break
    }
    if (dryRun) {
      emit('info', 'dry-run', 'Dry run: not submitting', {
        spenders: [...bySpender.keys()],
      })
      stoppedBecause = 'dry-run'
      break
    }

    let roundSubmitted = 0
    let index = 0
    const duplicateSpendsToRelink: Array<{ outpoint: string; spendTxid: string }> = []
    for (const { parent, spender, status } of bySpender.values()) {
      index += 1
      const label = `[${index}/${bySpender.size}] ${spender}`
      const parentId = `${parent.txid}_${parent.vout}`
      try {
        const outcome = await submitSpender(originId, spender, parent.txid)
        if (outcome.admitted.length > 0) {
          roundSubmitted += 1
          submitted += 1
        } else {
          // Overlay skipped as duplicate (already in applied_txs), yet parent is still
          // marked unspent — queue a setSpends repair so the frontier advances instead of looping.
          for (const spend of spends) {
            if (spend.spender === spender) {
              duplicateSpendsToRelink.push({
                outpoint: `${spend.parent.txid}_${spend.parent.vout}`,
                spendTxid: spender,
              })
            }
          }
        }
        emit('info', 'submit', `${label} ${describeAdmitted(outcome.admitted)}`, {
          parent: parentId,
          chainStatus: status,
          ...outcome,
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        gaveUp.add(spender)
        failures.push({ txid: spender, parent: parentId, reason })
        emit('error', 'submit', `${label} failed`, { parent: parentId, reason })
      }
    }

    if (duplicateSpendsToRelink.length > 0) {
      try {
        const repairRes = await callOverlayRepair(
          originId,
          { setSpends: duplicateSpendsToRelink },
          overlayAdminToken
        )
        if (repairRes.updatedSpends > 0) {
          roundSubmitted += repairRes.updatedSpends
          emit(
            'info',
            'repair',
            `Relinked ${repairRes.updatedSpends} parent spend(s) for already-indexed spender(s)`,
            repairRes
          )
        } else {
          for (const item of duplicateSpendsToRelink) gaveUp.add(item.spendTxid)
          emit(
            'warn',
            'repair',
            `Overlay repair updated 0 parent spend(s) for duplicate spender(s); skipping to avoid loop`,
            repairRes
          )
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        for (const item of duplicateSpendsToRelink) gaveUp.add(item.spendTxid)
        emit('warn', 'repair', `Could not relink parent spends for duplicate spender(s): ${reason}`)
      }
    }

    emit('info', 'round', `Round ${rounds} done: ${roundSubmitted} submitted, ${failures.length} failed so far`, {
      round: rounds,
      submitted: roundSubmitted,
    })

    if (roundSubmitted === 0) {
      stoppedBecause = 'no-progress'
      break
    }
  }

  const result: MinterCatchupResult = {
    originId,
    dryRun,
    rounds,
    submitted,
    failed: failures.length,
    stoppedBecause,
    failures,
    lineage,
  }

  // Phase 3: Audit the canonical tree & repair any partly indexed mints.
  let audit = await auditMints(originId)
  const hasAuditIssues =
    audit.incomplete.length > 0 ||
    audit.disconnectedMinterTxids.length > 0 ||
    !audit.supplyBalanced
  emit(hasAuditIssues ? 'warn' : 'info', 'audit', auditMessage(audit), audit)

  if (!dryRun && audit.incomplete.length > 0) {
    try {
      await callOverlayRepair(
        originId,
        { resetAppliedTxids: audit.incomplete.map((mint) => mint.txid) },
        overlayAdminToken
      )
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      emit('warn', 'repair', `Could not clear applied_txs before resubmit: ${reason}`)
    }

    for (const mint of audit.incomplete) {
      const parentTxid = mint.parentOutputId.slice(0, mint.parentOutputId.lastIndexOf('_'))
      try {
        const outcome = await submitSpender(originId, mint.txid, parentTxid)
        result.repaired = (result.repaired ?? 0) + 1
        emit('info', 'repair', `${mint.txid} ${describeAdmitted(outcome.admitted)}`, outcome)
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        failures.push({ txid: mint.txid, parent: mint.parentOutputId, reason })
        emit('error', 'repair', `${mint.txid} failed`, { reason })
      }
    }
    result.failed = failures.length
    audit = await auditMints(originId)
    emit(
      audit.incomplete.length > 0 || !audit.supplyBalanced ? 'warn' : 'info',
      'audit',
      `After repair: ${auditMessage(audit)}`,
      audit
    )
  }

  result.audit = audit

  emit(failures.length ? 'warn' : 'info', 'done', `Stopped: ${stoppedBecause}`, {
    rounds,
    submitted,
    failed: failures.length,
  })
  return result
}
