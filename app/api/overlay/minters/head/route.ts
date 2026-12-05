import { NextResponse } from 'next/server'

import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export const dynamic = 'force-dynamic'

type HistoryRow = {
  outpoint?: string
  txid?: string
  vout?: number
  outputIndex?: number
}

function toOutpoint(row: HistoryRow): string | null {
  if (typeof row.outpoint === 'string' && row.outpoint.trim()) {
    return row.outpoint.trim().replace('_', '.')
  }
  const idx = row.vout ?? row.outputIndex
  if (typeof row.txid === 'string' && row.txid && typeof idx === 'number') {
    return `${row.txid}.${idx}`
  }
  return null
}

/**
 * Lightweight newest-minter-outpoint probe replacing long-lived Lambda SSE streams.
 * Cached briefly at CloudFront so concurrent tabs share a single upstream check.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const shouldRefresh = searchParams.get('refresh') === '1'
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return NextResponse.json({ error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' }, { status: 500 })
  }

  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/history?limit=10&rev=true`

  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    })

    if (!response.ok) {
      return NextResponse.json(
        { error: `Overlay minter head lookup failed (${response.status})` },
        { status: 502 }
      )
    }

    const rows = (await response.json()) as unknown
    const outpoints = Array.isArray(rows)
      ? (rows as HistoryRow[]).map(toOutpoint).filter((v): v is string => Boolean(v))
      : []

    return NextResponse.json(
      {
        outpoints,
        head: outpoints[0] ?? null,
      },
      {
        headers: {
          'Cache-Control': shouldRefresh
            ? 'no-store, no-cache, must-revalidate, max-age=0'
            : 'public, s-maxage=2',
        },
      }
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
