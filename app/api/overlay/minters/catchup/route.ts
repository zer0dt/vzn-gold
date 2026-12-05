import { NextResponse } from 'next/server'

import { type CatchupLogEvent, catchUpMinterFrontier } from '@/app/lib/overlay/minter-catchup'

export const maxDuration = 800

function readBearer(request: Request): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization')?.trim() ?? '')
  return match?.[1]?.trim() || null
}

function flag(value: string | null, fallback: boolean): boolean {
  if (value === null) return fallback
  return value === '1' || value === 'true'
}

/**
 * Catch the local BSV-21 overlay up to chain by following spends of the live minter frontier.
 * Streams NDJSON: one log event per line, then `{ "phase": "result", ... }`.
 *
 * Auth: Authorization: Bearer $BACKFILL_SECRET
 * Query: maxRounds (default 50), dryRun=1
 */
export async function POST(request: Request) {
  const secret = process.env.BACKFILL_SECRET?.trim()
  if (!secret) {
    return NextResponse.json({ error: 'BACKFILL_SECRET is not configured' }, { status: 503 })
  }
  if (readBearer(request) !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return NextResponse.json({ error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' }, { status: 500 })
  }

  const { searchParams } = new URL(request.url)
  const requestedRounds = Number(searchParams.get('maxRounds') ?? 50)
  const maxRounds = Number.isInteger(requestedRounds) && requestedRounds > 0 ? Math.min(requestedRounds, 500) : 50
  const dryRun = flag(searchParams.get('dryRun'), false)

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (line: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`))
      }
      const log = (event: CatchupLogEvent) => {
        const print = event.level === 'error' ? console.error : event.level === 'warn' ? console.warn : console.log
        print(`[minter-catchup] ${event.phase}: ${event.message}`, event.data ?? '')
        write(event)
      }

      try {
        const overlayAdminToken = process.env.OVERLAY_ADMIN_TOKEN?.trim() || secret
        const result = await catchUpMinterFrontier({
          originId,
          maxRounds,
          dryRun,
          overlayAdminToken,
          log,
        })
        write({ phase: 'result', ...result })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        console.error('[minter-catchup] aborted', error)
        write({ at: new Date().toISOString(), level: 'error', phase: 'aborted', message })
      } finally {
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  })
}
