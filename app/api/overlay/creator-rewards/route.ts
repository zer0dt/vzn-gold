import { Transaction } from '@bsv/sdk'
import { NextResponse } from 'next/server'

import { resolveOverlayPostAuthors } from '@/app/lib/bap/identity'
import { getRawTransactionHexForTxid } from '@/app/lib/beef-cache'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { pkhHexToAddress } from '@/app/lib/overlay/llm21-mint'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const dynamic = 'force-dynamic'

const MAP_PREFIX_HEX = Buffer.from('1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5', 'utf8').toString('hex')
const P2PKH_REGEX = /^76a914([0-9a-f]{40})88ac$/i

type OverlayLockLikeRow = {
  txid?: string
  post_txid?: string
  block_height?: number
  locker_address?: string | null
  creator_vout?: number | null
  creator_address?: string | null
  creator_fee_sats?: number | null
}

export type CreatorRewardUtxo = {
  txid: string
  vout: number
  satoshis: number
  address: string
  postTxid: string
  blockHeight: number
  lockerAddress?: string | null
  lockerBapId?: string | null
  lockerName?: string | null
}

function findCreatorOutputInTx(
  tx: Transaction
): { vout: number; address: string; satoshis: number } | null {
  let likeIdx = -1
  for (let i = 0; i < tx.outputs.length; i += 1) {
    const hex = tx.outputs[i]?.lockingScript?.toHex().toLowerCase() ?? ''
    if (hex.startsWith('006a') && hex.includes(MAP_PREFIX_HEX)) {
      likeIdx = i
      break
    }
  }
  if (likeIdx < 0) return null

  // LockLikeMint1ColorParallel enforces: like (likeIdx), reward (+1), platformFee (+2), creatorFee (+3).
  const creatorIdx = likeIdx + 3
  const creatorOut = tx.outputs[creatorIdx]
  if (!creatorOut || !creatorOut.lockingScript || !creatorOut.satoshis || creatorOut.satoshis <= 0) {
    return null
  }
  const scriptHex = creatorOut.lockingScript.toHex()
  const match = P2PKH_REGEX.exec(scriptHex)
  if (!match) return null

  const address = pkhHexToAddress(match[1].toLowerCase())
  if (!address) return null

  return {
    vout: creatorIdx,
    address,
    satoshis: Number(creatorOut.satoshis),
  }
}

async function fetchUnspentOutpointKeysForAddress(address: string): Promise<Set<string> | null> {
  // Primary: WhatsOnChain confirmed + unconfirmed unspent outputs.
  try {
    const res = await fetch(
      `https://api.whatsonchain.com/v1/bsv/main/address/${encodeURIComponent(address)}/unspent/all`,
      { cache: 'no-store' }
    )
    if (res.ok) {
      const body = (await res.json()) as {
        result?: Array<{
          tx_hash?: string
          tx_pos?: number
          isSpentInMempoolTx?: boolean
        }>
      }
      if (Array.isArray(body?.result)) {
        const set = new Set<string>()
        for (const item of body.result) {
          if (item.isSpentInMempoolTx) continue
          if (typeof item.tx_hash === 'string' && typeof item.tx_pos === 'number') {
            set.add(`${item.tx_hash.toLowerCase()}:${item.tx_pos}`)
          }
        }
        return set
      }
    }
  } catch {
    // Fall through to Bitails.
  }

  // Fallback: Bitails unspent outputs.
  try {
    const res = await fetch(
      `https://api.bitails.io/address/${encodeURIComponent(address)}/unspent`,
      { cache: 'no-store' }
    )
    if (res.ok) {
      const body = (await res.json()) as {
        unspent?: Array<{ txid?: string; vout?: number }>
      }
      if (Array.isArray(body?.unspent)) {
        const set = new Set<string>()
        for (const item of body.unspent) {
          if (typeof item.txid === 'string' && typeof item.vout === 'number') {
            set.add(`${item.txid.toLowerCase()}:${item.vout}`)
          }
        }
        return set
      }
    }
  } catch {
    // Both failed.
  }

  return null
}

async function fetchOverlayLockLikes(
  originId: string,
  creatorAddresses?: string[]
): Promise<OverlayLockLikeRow[]> {
  const stackUrl = getOneSatStackUrl()
  const base = `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/lock-likes`
  const url =
    creatorAddresses && creatorAddresses.length > 0
      ? `${base}?creator=${encodeURIComponent(creatorAddresses.join(','))}`
      : base
  const res = await fetch(url, {
    headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    cache: 'no-store',
  })
  if (!res.ok) {
    throw new Error(`Overlay lock-likes request failed (${res.status})`)
  }
  const rows = (await res.json()) as OverlayLockLikeRow[]
  return Array.isArray(rows) ? rows : []
}

export async function GET(request: Request) {
  try {
    const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
    if (!originId) {
      return NextResponse.json({ error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' }, { status: 500 })
    }

    const { searchParams } = new URL(request.url)
    const rawAddressParam = searchParams.get('address') ?? searchParams.get('addresses') ?? ''
    const addresses = Array.from(
      new Set(
        rawAddressParam
          .split(',')
          .map((s) => s.trim())
          .filter((s) => /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(s))
      )
    )

    if (addresses.length === 0) {
      return NextResponse.json({ error: 'Valid address query parameter is required' }, { status: 400 })
    }
    const addressSet = new Set(addresses)

    // 1. Try indexed ?creator= query on 1sat-stack first.
    const indexedRows = await fetchOverlayLockLikes(originId, addresses)
    const candidates: CreatorRewardUtxo[] = []
    const seenOutpoints = new Set<string>()

    const hasIndexedCreatorData = indexedRows.some(
      (row) =>
        typeof row.creator_vout === 'number' &&
        typeof row.creator_address === 'string' &&
        typeof row.creator_fee_sats === 'number'
    )

    if (hasIndexedCreatorData) {
      for (const row of indexedRows) {
        if (
          typeof row.txid !== 'string' ||
          typeof row.creator_vout !== 'number' ||
          typeof row.creator_address !== 'string' ||
          typeof row.creator_fee_sats !== 'number' ||
          row.creator_fee_sats <= 0 ||
          !addressSet.has(row.creator_address)
        ) {
          continue
        }
        const txid = row.txid.toLowerCase()
        const key = `${txid}:${row.creator_vout}`
        if (seenOutpoints.has(key)) continue
        seenOutpoints.add(key)
        candidates.push({
          txid,
          vout: row.creator_vout,
          satoshis: row.creator_fee_sats,
          address: row.creator_address,
          postTxid: typeof row.post_txid === 'string' ? row.post_txid.toLowerCase() : '',
          blockHeight: typeof row.block_height === 'number' ? row.block_height : 0,
          lockerAddress:
            typeof row.locker_address === 'string' && row.locker_address.trim()
              ? row.locker_address.trim()
              : null,
        })
      }
    } else {
      // Fallback for rows indexed before 1sat-stack migrated creator columns:
      // read recent lock-likes from overlay and inspect output likeIdx + 3 via cached rawtx.
      const allRows = await fetchOverlayLockLikes(originId)
      await Promise.all(
        allRows.map(async (row) => {
          if (typeof row.txid !== 'string' || !row.txid) return
          const txid = row.txid.toLowerCase()
          try {
            const rawHex = await getRawTransactionHexForTxid(txid)
            const tx = Transaction.fromHex(rawHex)
            const creatorOut = findCreatorOutputInTx(tx)
            if (!creatorOut || !addressSet.has(creatorOut.address)) return
            const key = `${txid}:${creatorOut.vout}`
            if (seenOutpoints.has(key)) return
            seenOutpoints.add(key)
            candidates.push({
              txid,
              vout: creatorOut.vout,
              satoshis: creatorOut.satoshis,
              address: creatorOut.address,
              postTxid: typeof row.post_txid === 'string' ? row.post_txid.toLowerCase() : '',
              blockHeight: typeof row.block_height === 'number' ? row.block_height : 0,
              lockerAddress:
                typeof row.locker_address === 'string' && row.locker_address.trim()
                  ? row.locker_address.trim()
                  : null,
            })
          } catch {
            // Skip undecodable rows
          }
        })
      )
    }

    // 2. Intersect overlay creator-fee candidates with live unspent UTXOs per address
    //    so already-swept outputs are excluded while unrelated UTXOs (e.g. BAP identity) are never included.
    const unspentByAddress = new Map<string, Set<string> | null>()
    await Promise.all(
      addresses.map(async (addr) => {
        unspentByAddress.set(addr, await fetchUnspentOutpointKeysForAddress(addr))
      })
    )

    const unspentRewards = candidates.filter((c) => {
      const unspentSet = unspentByAddress.get(c.address)
      if (!unspentSet) return true // if chain API temporarily fails, don't hide overlay-confirmed rewards
      return unspentSet.has(`${c.txid}:${c.vout}`)
    })

    // 3. Resolve BAP IDs / usernames for lockers on unspent creator rewards.
    const lockerAddresses = unspentRewards
      .map((u) => u.lockerAddress)
      .filter((addr): addr is string => Boolean(addr))
    if (lockerAddresses.length > 0) {
      try {
        const authors = await resolveOverlayPostAuthors(
          lockerAddresses.map((address) => ({ address, app: DEFAULT_APP_NAME }))
        )
        for (const reward of unspentRewards) {
          if (!reward.lockerAddress) continue
          const author = authors.get(reward.lockerAddress)
          if (author) {
            reward.lockerBapId = author.bap_id
            reward.lockerName = author.username
          }
        }
      } catch {
        // Best-effort enrichment; fall back to lockerAddress.
      }
    }

    const totalSatoshis = unspentRewards.reduce((sum, u) => sum + u.satoshis, 0)

    return NextResponse.json({
      addresses,
      totalSatoshis,
      utxoCount: unspentRewards.length,
      utxos: unspentRewards,
    })
  } catch (error) {
    console.error('[creator-rewards] Error fetching creator rewards:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch creator rewards' },
      { status: 500 }
    )
  }
}
