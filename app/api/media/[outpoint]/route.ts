import { NextResponse } from 'next/server'

import { extractBMediaFromNetwork } from '@/app/lib/post-media-extract'

const GORILLA_CONTENT = 'https://ordinals.gorillapool.io/content'
const ONESAT_CONTENT = 'https://api.1sat.app/content'
const OUTPOINT_RE = /^([0-9a-f]{64})_([0-9]{1,4})$/i

function parseOutpoint(outpoint: string): { txid: string; vout: number } | null {
  const match = OUTPOINT_RE.exec(outpoint)
  if (!match) return null
  return { txid: match[1].toLowerCase(), vout: Number.parseInt(match[2], 10) }
}

function isMediaContentType(contentType: string | null): boolean {
  if (!contentType) return false
  const type = contentType.toLowerCase().split(';')[0].trim()
  return type.startsWith('image/') || type.startsWith('video/') || type.startsWith('audio/')
}

async function tryUpstream(
  url: string,
  source: string,
  headOnly = false
): Promise<NextResponse | null> {
  try {
    const upstream = await fetch(url, {
      method: headOnly ? 'HEAD' : 'GET',
      cache: 'force-cache',
    })
    const contentType = upstream.headers.get('content-type')
    if (upstream.ok && isMediaContentType(contentType) && (headOnly || upstream.body)) {
      return new NextResponse(headOnly ? null : upstream.body, {
        status: 200,
        headers: {
          'content-type': contentType!,
          'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
          'x-media-source': source,
        },
      })
    }
  } catch {
    // try next source
  }
  return null
}

/**
 * Serve attachments for a `{txid}_{vout}` outpoint (posts + BAP avatar/cover).
 *
 * Prefers indexed CDNs (GorillaPool / 1Sat). Falls back to extracting Bitcom B
 * or ordinal inscription bytes from the raw tx so unconfirmed media still loads.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ outpoint: string }> }
) {
  const { outpoint } = await context.params
  const parsed = parseOutpoint(outpoint)
  if (!parsed) {
    return NextResponse.json({ error: 'Invalid outpoint' }, { status: 400 })
  }

  const { txid, vout } = parsed
  const key = `${txid}_${vout}`

  const fromGorilla = await tryUpstream(
    `${GORILLA_CONTENT}/${key}`,
    'gorillapool'
  )
  if (fromGorilla) return fromGorilla

  const fromOneSat = await tryUpstream(`${ONESAT_CONTENT}/${key}`, '1sat')
  if (fromOneSat) return fromOneSat

  const extracted = await extractBMediaFromNetwork(txid, vout)
  if (!extracted) {
    return NextResponse.json(
      { error: 'Media not found for outpoint' },
      { status: 404 }
    )
  }

  if (!isMediaContentType(extracted.contentType)) {
    // Text B outputs (captions) are not renderable as <img>/<video>.
    return NextResponse.json(
      { error: `Outpoint is ${extracted.contentType}, not image/video` },
      { status: 404 }
    )
  }

  return new NextResponse(Buffer.from(extracted.data), {
    status: 200,
    headers: {
      'content-type': extracted.contentType,
      'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
      'x-media-source':
        extracted.source === 'ordinal' ? 'tx-extract-ord' : 'tx-extract',
    },
  })
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ outpoint: string }> }
) {
  const { outpoint } = await context.params
  const parsed = parseOutpoint(outpoint)
  if (!parsed) {
    return new NextResponse(null, { status: 400 })
  }

  const key = `${parsed.txid}_${parsed.vout}`
  const fromGorilla = await tryUpstream(`${GORILLA_CONTENT}/${key}`, 'gorillapool', true)
  if (fromGorilla) return fromGorilla

  const fromOneSat = await tryUpstream(`${ONESAT_CONTENT}/${key}`, '1sat', true)
  if (fromOneSat) return fromOneSat

  const response = await GET(request, context)
  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  })
}
