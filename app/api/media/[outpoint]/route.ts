import { NextResponse } from 'next/server'

import { extractBMediaFromNetwork } from '@/app/lib/post-media-extract'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GORILLA_CONTENT = 'https://ordinals.gorillapool.io/content'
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

/**
 * Serve post attachments (images/videos) for a `{txid}_{vout}` outpoint.
 *
 * Prefers GorillaPool (indexed ordinals). Falls back to extracting the Bitcom B
 * payload from the raw transaction so unconfirmed Twetch media still plays.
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
  const gorillaURL = `${GORILLA_CONTENT}/${txid}_${vout}`

  try {
    const upstream = await fetch(gorillaURL, { cache: 'force-cache' })
    const contentType = upstream.headers.get('content-type')
    if (upstream.ok && isMediaContentType(contentType) && upstream.body) {
      return new NextResponse(upstream.body, {
        status: 200,
        headers: {
          'content-type': contentType!,
          'cache-control': 'public, max-age=86400, stale-while-revalidate=604800',
          'x-media-source': 'gorillapool',
        },
      })
    }
  } catch {
    // fall through to raw-tx extract
  }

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
      'x-media-source': 'tx-extract',
    },
  })
}

export async function HEAD(
  request: Request,
  context: { params: Promise<{ outpoint: string }> }
) {
  const response = await GET(request, context)
  return new NextResponse(null, {
    status: response.status,
    headers: response.headers,
  })
}
