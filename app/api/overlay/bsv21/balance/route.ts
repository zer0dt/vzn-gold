import { NextResponse } from 'next/server'

import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

type OverlayBalanceResponse = {
  balance?: number
  utxoCount?: number
}

function normalizeBsv21OriginId(raw: string): string {
  const originId = raw.trim()
  if (!originId) return ''
  return originId.includes('_') ? originId : `${originId}_0`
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
    const results = await Promise.all(
      addresses.map(async (addr) => {
        const upstreamUrl = `${stackUrl}/1sat/bsv21/${encodeURIComponent(
          originId
        )}/p2pkh/${encodeURIComponent(addr)}/balance`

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
          throw Object.assign(new Error('Overlay balance lookup failed'), {
            status: upstream.status,
            overlay: payload,
          })
        }

        const data = payload as OverlayBalanceResponse
        return {
          balance: typeof data.balance === 'number' ? data.balance : 0,
          utxoCount: typeof data.utxoCount === 'number' ? data.utxoCount : 0,
        }
      })
    )

    const balance = results.reduce((sum, r) => sum + r.balance, 0)
    const utxoCount = results.reduce((sum, r) => sum + r.utxoCount, 0)

    return NextResponse.json({
      balance,
      utxoCount,
      originId,
      address: addresses[0],
      addresses,
    })
  } catch (error) {
    const errObj = error as { status?: number; overlay?: unknown; message?: string }
    if (typeof errObj?.status === 'number') {
      return NextResponse.json(
        { error: 'Overlay balance lookup failed', status: errObj.status, overlay: errObj.overlay },
        { status: errObj.status }
      )
    }
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: `Overlay balance lookup unreachable: ${message}` }, { status: 502 })
  }
}

