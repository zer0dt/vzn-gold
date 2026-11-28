import { bsv } from 'scrypt-ts'

import {
  extractUnlockHeightFromLockScript,
  normalizeTxidList,
  preferLockVout,
  scriptLocksToPkh,
  type FindLocksStreamEvent,
  type FoundLock,
} from '@/app/lib/bip38/lock-scan'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'

export const dynamic = 'force-dynamic'

const WOC_BASE = 'https://api.whatsonchain.com/v1/bsv/main'
const DEFAULT_MAX_HISTORY = 400
const MAX_HISTORY_CAP = 1000
const TX_BULK_SIZE = 20

type WocHistoryRow = { tx_hash?: string; height?: number }
type WocVout = {
  n?: number
  value?: number | string
  scriptPubKey?: { hex?: string }
}
type WocTxDetail = {
  txid?: string
  confirmations?: number
  vout?: WocVout[]
}

function pkhFromAddress(address: string): string {
  const addr = bsv.Address.fromString(address.trim())
  return addr.hashBuffer.toString('hex')
}

function ndjsonLine(event: FindLocksStreamEvent): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`)
}

async function fetchAddressHistory(
  address: string,
  maxHistory: number
): Promise<string[]> {
  const response = await fetchWhatsOnChain(
    `${WOC_BASE}/address/${encodeURIComponent(address)}/history`
  )
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`WhatsOnChain history failed: ${response.status} ${text}`)
  }
  const rows = (await response.json()) as WocHistoryRow[]
  if (!Array.isArray(rows)) return []
  const sorted = [...rows].sort((a, b) => (b.height ?? 0) - (a.height ?? 0))
  const txids: string[] = []
  for (const row of sorted) {
    const txid =
      typeof row.tx_hash === 'string' ? row.tx_hash.trim().toLowerCase() : ''
    if (!/^[0-9a-f]{64}$/.test(txid)) continue
    if (!txids.includes(txid)) txids.push(txid)
    if (txids.length >= maxHistory) break
  }
  return txids
}

async function isOutpointSpent(
  txid: string,
  vout: number
): Promise<{ spent: boolean; spentTxid: string | null }> {
  const response = await fetchWhatsOnChain(
    `${WOC_BASE}/tx/${txid}/${vout}/confirmed/spent`
  )
  if (response.status === 404) {
    return { spent: false, spentTxid: null }
  }
  if (!response.ok) {
    return { spent: false, spentTxid: null }
  }
  const data = (await response.json()) as { txid?: string }
  const spentTxid =
    typeof data?.txid === 'string' && /^[0-9a-f]{64}$/i.test(data.txid)
      ? data.txid.toLowerCase()
      : null
  return { spent: true, spentTxid }
}

function lerp(from: number, to: number, t: number): number {
  return Math.round(from + (to - from) * Math.min(1, Math.max(0, t)))
}

export async function POST(req: Request) {
  const body = (await req.json()) as {
    address?: string
    pkhHex?: string
    txids?: unknown
    maxHistory?: number
    stream?: boolean
  }

  const stream = body.stream !== false
  const address = typeof body.address === 'string' ? body.address.trim() : ''
  if (!address) {
    return Response.json({ error: 'address is required' }, { status: 400 })
  }

  let pkhHex =
    typeof body.pkhHex === 'string' ? body.pkhHex.trim().toLowerCase() : ''
  if (!pkhHex) {
    try {
      pkhHex = pkhFromAddress(address)
    } catch {
      return Response.json({ error: 'Invalid Bitcoin address' }, { status: 400 })
    }
  }
  if (!/^[0-9a-f]{40}$/.test(pkhHex)) {
    return Response.json({ error: 'Invalid pkhHex' }, { status: 400 })
  }

  const maxHistory = Math.min(
    Math.max(
      Number.isFinite(body.maxHistory) ? Number(body.maxHistory) : DEFAULT_MAX_HISTORY,
      1
    ),
    MAX_HISTORY_CAP
  )
  const manualTxids = normalizeTxidList(body.txids)

  if (!stream) {
    try {
      const result = await runFindLocks({
        address,
        pkhHex,
        maxHistory,
        manualTxids,
      })
      return Response.json(result)
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown error'
      return Response.json({ error: message }, { status: 500 })
    }
  }

  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: FindLocksStreamEvent) => {
        controller.enqueue(ndjsonLine(event))
      }

      try {
        emit({
          type: 'progress',
          phase: 'history',
          message: 'Fetching WhatsOnChain address history…',
          percent: 4,
        })

        const historyTxids = await fetchAddressHistory(address, maxHistory)
        const candidateTxids = Array.from(
          new Set([...manualTxids, ...historyTxids])
        )

        emit({
          type: 'progress',
          phase: 'history',
          message: `Found ${historyTxids.length} history tx${historyTxids.length === 1 ? '' : 's'} (${candidateTxids.length} candidates)`,
          percent: 12,
          current: historyTxids.length,
          total: maxHistory,
        })

        const byTxid = new Map<string, WocTxDetail>()
        const txChunkCount = Math.max(
          1,
          Math.ceil(candidateTxids.length / TX_BULK_SIZE)
        )
        for (let i = 0; i < candidateTxids.length; i += TX_BULK_SIZE) {
          const chunkIndex = Math.floor(i / TX_BULK_SIZE) + 1
          const chunk = candidateTxids.slice(i, i + TX_BULK_SIZE)
          emit({
            type: 'progress',
            phase: 'txs',
            message: `Fetching tx details ${chunkIndex}/${txChunkCount}…`,
            percent: lerp(12, 50, chunkIndex / txChunkCount),
            current: Math.min(i + chunk.length, candidateTxids.length),
            total: candidateTxids.length,
          })
          const response = await fetchWhatsOnChain(`${WOC_BASE}/txs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ txids: chunk }),
          })
          if (!response.ok) {
            const text = await response.text()
            throw new Error(
              `WhatsOnChain txs failed: ${response.status} ${text}`
            )
          }
          const data = await response.json()
          if (Array.isArray(data)) {
            for (const detail of data as WocTxDetail[]) {
              if (detail?.txid) byTxid.set(detail.txid.toLowerCase(), detail)
            }
          }
        }

        emit({
          type: 'progress',
          phase: 'locks',
          message: 'Matching gated lock scripts…',
          percent: 55,
        })

        type PendingLock = Omit<FoundLock, 'spent' | 'spentTxid'>
        const pending: PendingLock[] = []

        for (const txid of candidateTxids) {
          const detail = byTxid.get(txid)
          if (!detail) continue
          const vouts = Array.isArray(detail.vout) ? detail.vout : []
          const matching: Array<{
            n: number
            scriptHex: string
            satoshis: number
          }> = []
          for (const vout of vouts) {
            const n = typeof vout.n === 'number' ? vout.n : -1
            const scriptHex = vout.scriptPubKey?.hex
            if (n < 0 || !scriptHex || !scriptLocksToPkh(scriptHex, pkhHex)) {
              continue
            }
            const valueBSV =
              typeof vout.value === 'number'
                ? vout.value
                : Number(vout.value || 0)
            const satoshis = Math.round(valueBSV * 100_000_000)
            if (satoshis <= 0) continue
            matching.push({ n, scriptHex, satoshis })
          }
          const chosen = preferLockVout(matching)
          if (!chosen) continue
          const unlockHeight = extractUnlockHeightFromLockScript(
            chosen.scriptHex,
            pkhHex
          )
          if (typeof unlockHeight !== 'number' || unlockHeight <= 0) continue
          pending.push({
            txid,
            vout: chosen.n,
            satoshis: chosen.satoshis,
            unlockHeight,
            source: manualTxids.includes(txid) ? 'manual' : 'woc',
          })
        }

        emit({
          type: 'progress',
          phase: 'spent',
          message:
            pending.length === 0
              ? 'No lock outputs found in WhatsOnChain history'
              : `Checking spend status for ${pending.length} lock${pending.length === 1 ? '' : 's'}…`,
          percent: 60,
          current: 0,
          total: pending.length,
        })

        const locksByOutpoint = new Map<string, FoundLock>()
        for (let i = 0; i < pending.length; i += 1) {
          const row = pending[i]
          emit({
            type: 'progress',
            phase: 'spent',
            message: `Checking spend status ${i + 1}/${pending.length}…`,
            percent: lerp(60, 96, (i + 1) / Math.max(pending.length, 1)),
            current: i + 1,
            total: pending.length,
          })
          const { spent, spentTxid } = await isOutpointSpent(row.txid, row.vout)
          locksByOutpoint.set(`${row.txid}.${row.vout}`, {
            ...row,
            spent,
            spentTxid,
          })
        }

        const locks = Array.from(locksByOutpoint.values()).sort(
          (a, b) => a.unlockHeight - b.unlockHeight
        )

        emit({
          type: 'progress',
          phase: 'done',
          message: `Found ${locks.length} lock${locks.length === 1 ? '' : 's'}`,
          percent: 100,
        })
        emit({
          type: 'done',
          address,
          pkhHex,
          scannedHistory: historyTxids.length,
          scannedCandidates: candidateTxids.length,
          locks,
        })
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : 'Unknown error'
        console.error('[bip38/find-locks]', error)
        emit({ type: 'error', error: message })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(readable, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

async function runFindLocks(args: {
  address: string
  pkhHex: string
  maxHistory: number
  manualTxids: string[]
}) {
  const historyTxids = await fetchAddressHistory(args.address, args.maxHistory)
  const candidateTxids = Array.from(
    new Set([...args.manualTxids, ...historyTxids])
  )

  const byTxid = new Map<string, WocTxDetail>()
  for (let i = 0; i < candidateTxids.length; i += TX_BULK_SIZE) {
    const chunk = candidateTxids.slice(i, i + TX_BULK_SIZE)
    const response = await fetchWhatsOnChain(`${WOC_BASE}/txs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txids: chunk }),
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(`WhatsOnChain txs failed: ${response.status} ${text}`)
    }
    const data = await response.json()
    if (Array.isArray(data)) {
      for (const detail of data as WocTxDetail[]) {
        if (detail?.txid) byTxid.set(detail.txid.toLowerCase(), detail)
      }
    }
  }

  const locksByOutpoint = new Map<string, FoundLock>()
  for (const txid of candidateTxids) {
    const detail = byTxid.get(txid)
    if (!detail) continue
    const vouts = Array.isArray(detail.vout) ? detail.vout : []
    const matching: Array<{ n: number; scriptHex: string; satoshis: number }> =
      []
    for (const vout of vouts) {
      const n = typeof vout.n === 'number' ? vout.n : -1
      const scriptHex = vout.scriptPubKey?.hex
      if (n < 0 || !scriptHex || !scriptLocksToPkh(scriptHex, args.pkhHex)) {
        continue
      }
      const valueBSV =
        typeof vout.value === 'number' ? vout.value : Number(vout.value || 0)
      const satoshis = Math.round(valueBSV * 100_000_000)
      if (satoshis <= 0) continue
      matching.push({ n, scriptHex, satoshis })
    }
    const chosen = preferLockVout(matching)
    if (!chosen) continue
    const unlockHeight = extractUnlockHeightFromLockScript(
      chosen.scriptHex,
      args.pkhHex
    )
    if (typeof unlockHeight !== 'number' || unlockHeight <= 0) continue
    const { spent, spentTxid } = await isOutpointSpent(txid, chosen.n)
    locksByOutpoint.set(`${txid}.${chosen.n}`, {
      txid,
      vout: chosen.n,
      satoshis: chosen.satoshis,
      unlockHeight,
      spent,
      spentTxid,
      source: args.manualTxids.includes(txid) ? 'manual' : 'woc',
    })
  }

  return {
    address: args.address,
    pkhHex: args.pkhHex,
    scannedHistory: historyTxids.length,
    scannedCandidates: candidateTxids.length,
    locks: Array.from(locksByOutpoint.values()).sort(
      (a, b) => a.unlockHeight - b.unlockHeight
    ),
  }
}
