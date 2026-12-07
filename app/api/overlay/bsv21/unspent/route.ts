import { NextResponse } from 'next/server'

import { loadOverlayLockLikes } from '@/app/lib/overlay/lock-likes'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

type RawIndexedOutput = {
  outpoint?: string
  txid?: string
  vout?: number
  blockHeight?: number
  height?: number
  score?: number
  data?: {
    bsv21?: {
      amt?: string | number
      amount?: string | number
      id?: string
      op?: string
      sym?: string
    }
  }
}

export type Bsv21UnspentUtxo = {
  outpoint: string
  txid: string
  vout: number
  amt: number
  address: string
  timestamp: number | null
  postTxid: string | null
}

function normalizeBsv21OriginId(raw: string): string {
  const originId = raw.trim()
  if (!originId) return ''
  return originId.includes('_') ? originId : `${originId}_0`
}

function parseOutpointParts(raw: RawIndexedOutput): { txid: string; vout: number } | null {
  if (typeof raw.outpoint === 'string') {
    const match = /^([0-9a-f]{64})[._:](\d+)$/i.exec(raw.outpoint.trim())
    if (match) {
      return { txid: match[1].toLowerCase(), vout: Number(match[2]) }
    }
  }
  if (
    typeof raw.txid === 'string' &&
    /^[0-9a-f]{64}$/i.test(raw.txid.trim()) &&
    typeof raw.vout === 'number' &&
    Number.isInteger(raw.vout) &&
    raw.vout >= 0
  ) {
    return { txid: raw.txid.trim().toLowerCase(), vout: raw.vout }
  }
  return null
}

function parseTokenAmount(raw: RawIndexedOutput): number {
  const candidate = raw.data?.bsv21?.amt ?? raw.data?.bsv21?.amount
  if (typeof candidate === 'number' && Number.isFinite(candidate)) {
    return Math.max(0, Math.floor(candidate))
  }
  if (typeof candidate === 'string' && candidate.trim()) {
    const parsed = Number(candidate.trim())
    if (Number.isFinite(parsed)) return Math.max(0, Math.floor(parsed))
  }
  return 0
}

function parseTimestampMs(raw: RawIndexedOutput): number | null {
  if (typeof raw.score === 'number' && Number.isFinite(raw.score) && raw.score > 1_000_000_000) {
    return raw.score > 1_000_000_000_000 ? Math.floor(raw.score) : Math.floor(raw.score * 1000)
  }
  return null
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawAddress = searchParams.get('address')?.trim() ?? ''
  const addresses = Array.from(
    new Set(
      rawAddress
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean)
    )
  ).slice(0, 10)
  const originIdParam = searchParams.get('originId')?.trim()
  const originIdEnv = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  const originId = normalizeBsv21OriginId(originIdParam || originIdEnv || '')

  if (addresses.length === 0) {
    return NextResponse.json({ error: 'Missing address' }, { status: 400 })
  }

  if (!originId) {
    return NextResponse.json({ error: 'Missing originId' }, { status: 500 })
  }

  try {
    const stackUrl = getOneSatStackUrl()
    const [addressResponses, lockLikes] = await Promise.all([
      Promise.all(
        addresses.map(async (addr) => {
          const upstreamUrl = `${stackUrl}/1sat/bsv21/${encodeURIComponent(
            originId
          )}/p2pkh/${encodeURIComponent(addr)}/unspent?limit=200&rev=true`
          const upstream = await fetch(upstreamUrl, {
            method: 'GET',
            cache: 'no-store',
            headers: overlayUpstreamHeaders(stackUrl, { accept: 'application/json' }),
          })
          const text = await upstream.text()
          let payload: unknown
          try {
            payload = JSON.parse(text)
          } catch {
            payload = { raw: text }
          }
          if (!upstream.ok) {
            throw Object.assign(new Error('Overlay unspent lookup failed'), {
              status: upstream.status,
              overlay: payload,
            })
          }
          const rawList: RawIndexedOutput[] = Array.isArray(payload)
            ? payload
            : Array.isArray((payload as { outputs?: unknown })?.outputs)
              ? ((payload as { outputs: RawIndexedOutput[] }).outputs)
              : []
          return { addr, rawList }
        })
      ),
      loadOverlayLockLikes().catch(() => []),
    ])

    const postTxidByMintTxid = new Map<string, string>()
    for (const like of lockLikes) {
      if (like.txid && like.post_txid) {
        postTxidByMintTxid.set(like.txid.toLowerCase(), like.post_txid.toLowerCase())
      }
    }

    const utxos: Bsv21UnspentUtxo[] = []
    const seen = new Set<string>()
    for (const { addr, rawList } of addressResponses) {
      for (const item of rawList) {
        const parts = parseOutpointParts(item)
        if (!parts) continue
        const outpoint = `${parts.txid}.${parts.vout}`
        if (seen.has(outpoint)) continue
        seen.add(outpoint)
        utxos.push({
          outpoint,
          txid: parts.txid,
          vout: parts.vout,
          amt: parseTokenAmount(item),
          address: addr,
          timestamp: parseTimestampMs(item),
          postTxid: postTxidByMintTxid.get(parts.txid) ?? null,
        })
      }
    }

    utxos.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    const totalAmt = utxos.reduce((sum, u) => sum + u.amt, 0)

    return NextResponse.json({
      originId,
      address: addresses[0],
      addresses,
      totalAmt,
      utxoCount: utxos.length,
      utxos,
    })
  } catch (error) {
    const errObj = error as { status?: number; overlay?: unknown }
    if (typeof errObj?.status === 'number') {
      return NextResponse.json(
        { error: 'Overlay unspent lookup failed', status: errObj.status, overlay: errObj.overlay },
        { status: errObj.status }
      )
    }
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Overlay unspent lookup unreachable: ${message}` },
      { status: 502 }
    )
  }
}
