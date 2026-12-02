import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { ONESAT_MAINNET_URL } from '@1sat/types'

import { getSessionUser } from '@/app/lib/auth/session'
import { clearBapAuthorCacheForBapId } from '@/app/lib/bap/identity'
import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const SUBMIT_TIMEOUT_MS = 10_000

async function submitBeefToBapOverlay(
  baseUrl: string,
  body: Buffer
): Promise<{ url: string; ok: boolean; status: number }> {
  const normalized = baseUrl.replace(/\/+$/, '')
  const url = `${normalized}/1sat/bap/overlay/submit`
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), SUBMIT_TIMEOUT_MS)

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: overlayUpstreamHeaders(normalized, {
        'Content-Type': 'application/octet-stream',
        'x-topics': 'tm_bap',
      }),
      body: new Uint8Array(body),
      cache: 'no-store',
      signal: controller.signal,
    })
    return { url, ok: res.ok, status: res.status }
  } catch {
    return { url, ok: false, status: 0 }
  } finally {
    clearTimeout(timeout)
  }
}

/**
 * Submit a freshly broadcast BAP transaction BEEF directly to `tm_bap` on both
 * the public 1Sat API and the configured 1sat-stack, then immediately expire
 * Next.js cache entries for `/bap/[bapId]` so a hard refresh reflects the edit.
 */
export async function POST(request: Request) {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let bapId = ''
  let txBytes: number[] | null = null

  try {
    const body = (await request.json()) as {
      bapId?: unknown
      tx?: unknown
    }
    if (typeof body.bapId !== 'string' || !body.bapId.trim()) {
      return NextResponse.json({ error: 'Missing bapId' }, { status: 400 })
    }
    bapId = body.bapId.trim()

    if (
      Array.isArray(body.tx) &&
      body.tx.length > 0 &&
      body.tx.every((n) => typeof n === 'number' && n >= 0 && n <= 255)
    ) {
      txBytes = body.tx
    }
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (session.bapId && session.bapId !== bapId) {
    return NextResponse.json(
      { error: 'Cannot submit profile update for another BAP identity' },
      { status: 403 }
    )
  }

  let submissions: Array<{ url: string; ok: boolean; status: number }> = []
  if (txBytes) {
    const beefBuffer = Buffer.from(txBytes)
    const targets = [
      ...new Set([ONESAT_MAINNET_URL.replace(/\/+$/, ''), getBsocialStackUrl()]),
    ]
    submissions = await Promise.all(
      targets.map((baseUrl) => submitBeefToBapOverlay(baseUrl, beefBuffer))
    )
  }

  clearBapAuthorCacheForBapId(bapId)
  revalidateTag(`bap-identity:${bapId}`, { expire: 0 })
  revalidatePath(`/bap/${bapId}`)

  return NextResponse.json({
    ok: true,
    bapId,
    submissions,
  })
}
