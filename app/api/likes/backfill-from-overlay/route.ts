import { NextResponse } from 'next/server'

import { backfillLikesFromOverlay } from '@/app/lib/likes/backfill-from-overlay'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}

function readBearer(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match?.[1]?.trim() || null
}

function asPositiveInt(
  value: unknown,
  fallback: number,
  max: number
): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number(value)
        : NaN
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) return fallback
  return Math.min(n, max)
}

/**
 * Rebuild posts + still-active likes from LLM21 overlay lookup.
 *
 * Auth: Authorization: Bearer $BACKFILL_SECRET
 * Query/body: limit, maxPages, dryRun
 */
export async function POST(request: Request) {
  const secret = process.env.BACKFILL_SECRET?.trim()
  if (!secret) {
    return NextResponse.json(
      { error: 'BACKFILL_SECRET is not configured' },
      { status: 503 }
    )
  }

  const token = readBearer(request)
  if (!token || token !== secret) {
    return unauthorized()
  }

  const { searchParams } = new URL(request.url)
  let body: Record<string, unknown> = {}
  try {
    const parsed = await request.json()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>
    }
  } catch {
    // query-only is fine
  }

  const limit = asPositiveInt(
    body.limit ?? searchParams.get('limit'),
    50,
    100
  )
  const maxPages = asPositiveInt(
    body.maxPages ?? searchParams.get('maxPages'),
    20,
    200
  )
  const dryRunRaw = body.dryRun ?? searchParams.get('dryRun')
  const dryRun =
    dryRunRaw === true ||
    dryRunRaw === 1 ||
    dryRunRaw === '1' ||
    dryRunRaw === 'true'

  try {
    const result = await backfillLikesFromOverlay({
      limit,
      maxPages,
      dryRun,
    })
    return NextResponse.json(result)
  } catch (error) {
    console.error('[likes/backfill-from-overlay]', error)
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
