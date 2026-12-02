import { NextResponse } from 'next/server'

import { getSessionUser } from '@/app/lib/auth/session'
import { loadOverlayLockLikes, type OverlayLockLike } from '@/app/lib/overlay/lock-likes'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'
import type { Like } from '@/types'

const LOCK_VOUT = 2
const WOC_UTXOS_SPENT = 'https://api.whatsonchain.com/v1/bsv/main/utxos/spent'
const WOC_SPENT_BATCH = 20

const globalSpentStore = globalThis as typeof globalThis & {
  __vznSpentVaultLocks?: Map<string, string>
}
/** Spent lock outpoints are immutable once spent on-chain; cache txid -> spending txid. */
const spentLockCache = (globalSpentStore.__vznSpentVaultLocks ??= new Map())

type WocSpentRow = {
  utxo?: { txid?: string; vout?: number }
  spentIn?: { txid?: string } | null
}

async function resolveSpentLocks(txids: string[]): Promise<Map<string, string>> {
  const spent = new Map<string, string>()
  const unchecked: string[] = []

  for (const raw of txids) {
    const txid = raw.trim().toLowerCase()
    if (!txid) continue
    const cached = spentLockCache.get(txid)
    if (cached) {
      spent.set(txid, cached)
    } else {
      unchecked.push(txid)
    }
  }

  for (let i = 0; i < unchecked.length; i += WOC_SPENT_BATCH) {
    const batch = unchecked.slice(i, i + WOC_SPENT_BATCH)
    const response = await fetchWhatsOnChain(WOC_UTXOS_SPENT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        utxos: batch.map((txid) => ({ txid, vout: LOCK_VOUT })),
      }),
    })
    if (!response.ok) continue
    const rows = (await response.json()) as WocSpentRow[]
    for (const row of rows) {
      const txid = row.utxo?.txid?.trim().toLowerCase()
      const spentTxid = row.spentIn?.txid?.trim().toLowerCase()
      if (txid && spentTxid && /^[0-9a-f]{64}$/.test(spentTxid)) {
        spentLockCache.set(txid, spentTxid)
        spent.set(txid, spentTxid)
      }
    }
  }

  return spent
}

function originId(): string {
  return process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim() || ''
}

function toVaultLike(like: OverlayLockLike, userId: string, spentTxid: string | null = null): Like {
  const now = new Date().toISOString()
  return {
    txid: like.txid,
    contract_id: originId(),
    contract_input_txid: like.txid,
    contract_input_vout: 0,
    contract_output_vout: null,
    reward_amount: null,
    mint_index: null,
    post_txid: like.post_txid,
    user_id: userId,
    sats_amount: like.sats_amount,
    blocks_locked: like.blocks_locked,
    block_height: like.block_height,
    unlock_height: like.unlock_height,
    is_spent: Boolean(spentTxid),
    spent_txid: spentTxid,
    created_at: now,
  }
}

function matchesAddress(like: OverlayLockLike, addresses: Set<string>): boolean {
  if (addresses.has(like.locker_address.toLowerCase())) return true
  if (like.lock_address && addresses.has(like.lock_address.toLowerCase())) return true
  return false
}

/**
 * Vault locks for the signed-in wallet from the overlay index.
 * `tab=active` → still locked; `tab=unlockable` → unlock height reached.
 */
export async function GET(request: Request) {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { searchParams } = new URL(request.url)
  const tab = (searchParams.get('tab') || 'active') as 'active' | 'unlockable' | 'spent'
  const tip = Number(searchParams.get('block_height') ?? 0) || 0

  const addresses = new Set(
    [session.ownerAddress, session.paymentAddress, session.id]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLowerCase())
  )

  try {
    const all = (
      await loadOverlayLockLikes(tab === 'active' && tip > 0 ? { tip } : undefined)
    ).filter((like) => matchesAddress(like, addresses))

    let likes: Like[]
    if (tab === 'active') {
      likes = all
        .filter((like) => like.unlock_height > tip)
        .map((like) => toVaultLike(like, session.id))
    } else {
      const matured = all.filter((like) => like.unlock_height <= tip)
      const spentByTxid = await resolveSpentLocks(matured.map((like) => like.txid))
      if (tab === 'unlockable') {
        likes = matured
          .filter((like) => !spentByTxid.has(like.txid.toLowerCase()))
          .map((like) => toVaultLike(like, session.id))
      } else {
        likes = matured
          .filter((like) => spentByTxid.has(like.txid.toLowerCase()))
          .map((like) => toVaultLike(like, session.id, spentByTxid.get(like.txid.toLowerCase()) ?? null))
      }
    }
    const totalSatsLocked = likes.reduce((sum, like) => sum + like.sats_amount, 0)

    return NextResponse.json({
      likes,
      hasMore: false,
      totalCount: likes.length,
      totalSatsLocked,
    })
  } catch (error) {
    console.error('[vault-locks]', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Vault lock lookup failed' },
      { status: 502 }
    )
  }
}
