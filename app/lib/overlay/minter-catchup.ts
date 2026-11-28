import { buildCachedBeefFromRawTx, getRawTransactionHexForTxid } from '@/app/lib/beef-cache'
import { isBsv21MinterPoolOp } from '@/app/lib/bsv21-minter-pool'
import { buildMinterTree, fetchBsv21MinterHistory } from '@/app/lib/overlay/bsv21-minter-tree'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'
import { submitBeefToOverlay } from '@/app/lib/overlay-submit'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'

const WOC_UTXOS_SPENT = 'https://api.whatsonchain.com/v1/bsv/main/utxos/spent'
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
  log: CatchupLogger
}

export type MinterCatchupResult = {
  originId: string
  dryRun: boolean
  rounds: number
  submitted: number
  failed: number
  stoppedBecause: 'frontier-unspent' | 'no-progress' | 'max-rounds' | 'dry-run'
  failures: Array<{ txid: string; parent: string; reason: string }>
  repaired?: number
  audit?: MintAudit
}

type Outpoint = { txid: string; vout: number }

type OverlayEventRow = {
  txid?: string
  vout?: number
  outputIndex?: number
  outpoint?: string
  data?: { bsv21?: { address?: string; amt?: string; op?: string; id?: string } }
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
  if (row.txid && Number.isInteger(vout)) return { txid: row.txid, vout: vout as number }
  if (!row.outpoint) return null
  const separator = row.outpoint.includes('_') ? '_' : '.'
  const index = row.outpoint.lastIndexOf(separator)
  const parsed = Number(row.outpoint.slice(index + 1))
  return index > 0 && Number.isInteger(parsed)
    ? { txid: row.outpoint.slice(0, index), vout: parsed }
    : null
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

async function findSpends(outpoints: Outpoint[]): Promise<Array<{ parent: Outpoint; spender: string; status: string }>> {
  const spends: Array<{ parent: Outpoint; spender: string; status: string }> = []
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
      const spender = row.spentIn?.txid?.trim().toLowerCase()
      if (row.utxo && spender && /^[0-9a-f]{64}$/.test(spender)) {
        spends.push({ parent: row.utxo, spender, status: row.spentIn?.status ?? 'unknown' })
      }
    }
  }
  return spends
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

type MintAudit = {
  mintCount: number
  liveOutputCount: number
  rewardOutputs: number
  rewardTokens: string
  incomplete: Array<{ txid: string; parentOutputId: string; minterChildren: number; rewardOutputs: number }>
}

/**
 * A lock-like spends one minter and creates two minters plus a payee reward, so a healthy
 * index has live = likes + 1 (the launch minter is the +1) and one reward per like. The
 * launch that seats the full supply is not a like. A like short of two children or a reward
 * was only partly indexed and skews both the tree and the supply panel.
 */
async function auditMints(originId: string): Promise<MintAudit> {
  const history = await fetchBsv21MinterHistory(originId)
  const tree = buildMinterTree(originId, history)
  const rewardsByTxid = new Map<string, number>()
  let rewardTokens = BigInt(0)
  for (const row of history) {
    const bsv21 = row.data?.bsv21
    if (!row.txid || !bsv21?.address || bsv21.id !== originId || !/^[0-9]+$/.test(bsv21.amt ?? '')) continue
    rewardsByTxid.set(row.txid, (rewardsByTxid.get(row.txid) ?? 0) + 1)
    rewardTokens += BigInt(bsv21.amt as string)
  }

  const mints = tree.transactions.filter((tx) => tx.kind === 'mint')
  const incomplete = mints
    .map((tx) => ({
      txid: tx.txid,
      parentOutputId: tx.parentOutputId ?? '',
      minterChildren: tx.childOutputIds.length,
      rewardOutputs: rewardsByTxid.get(tx.txid) ?? 0,
    }))
    .filter((mint) => mint.minterChildren !== 2 || mint.rewardOutputs === 0)

  return {
    mintCount: mints.length,
    liveOutputCount: tree.stats.liveOutputCount,
    rewardOutputs: [...rewardsByTxid.values()].reduce((sum, count) => sum + count, 0),
    rewardTokens: rewardTokens.toString(),
    incomplete,
  }
}

function auditMessage(audit: MintAudit): string {
  const base = `${audit.mintCount} mints, ${audit.liveOutputCount} live minters, ${audit.rewardOutputs} reward outputs (${audit.rewardTokens} tokens)`
  return audit.incomplete.length
    ? `${base}; ${audit.incomplete.length} mint(s) only partly indexed`
    : `${base}; every mint fully indexed`
}

/**
 * Walks the minter frontier forward: every minter output the overlay still calls unspent is
 * checked on WhatsOnChain, and each spending tx is rebuilt as BEEF and submitted. The new
 * minter outputs it creates become the next frontier. Stops once the chain agrees with the
 * overlay that the frontier is unspent.
 */
export async function catchUpMinterFrontier(options: MinterCatchupOptions): Promise<MinterCatchupResult> {
  const { originId, maxRounds, dryRun, log } = options
  const topic = `tm_${originId}`
  const emit = (level: CatchupLogEvent['level'], phase: string, message: string, data?: Record<string, unknown>) =>
    log({ at: new Date().toISOString(), level, phase, message, data })

  const failures: MinterCatchupResult['failures'] = []
  const gaveUp = new Set<string>()
  let submitted = 0
  let rounds = 0
  let stoppedBecause: MinterCatchupResult['stoppedBecause'] = 'max-rounds'

  emit('info', 'start', `Catching up ${topic}`, { overlay: getOneSatStackUrl(), maxRounds, dryRun })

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
      stoppedBecause = 'frontier-unspent'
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
    for (const { parent, spender, status } of bySpender.values()) {
      index += 1
      const label = `[${index}/${bySpender.size}] ${spender}`
      const parentId = `${parent.txid}_${parent.vout}`
      try {
        const outcome = await submitSpender(originId, spender, parent.txid)
        roundSubmitted += 1
        submitted += 1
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
  }

  let audit = await auditMints(originId)
  emit(audit.incomplete.length ? 'warn' : 'info', 'audit', auditMessage(audit), audit)

  if (!dryRun && audit.incomplete.length > 0) {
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
    emit(audit.incomplete.length ? 'warn' : 'info', 'audit', `After repair: ${auditMessage(audit)}`, audit)
  }

  result.audit = audit

  emit(failures.length ? 'warn' : 'info', 'done', `Stopped: ${stoppedBecause}`, {
    rounds,
    submitted,
    failed: failures.length,
  })
  return result
}
