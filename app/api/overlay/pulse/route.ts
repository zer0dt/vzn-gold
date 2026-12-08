import { NextResponse } from 'next/server'
import { loadOverlayPulse } from '@/app/lib/overlay/pulse'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawLimit = Number(searchParams.get('limit') ?? 40)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.floor(rawLimit), 10), 80) : 40
  const refresh = searchParams.get('refresh') === '1'

  try {
    const snapshot = await loadOverlayPulse({ limit, refresh })
    return NextResponse.json(snapshot, {
      headers: {
        'Cache-Control': refresh
          ? 'no-store, no-cache, must-revalidate, max-age=0'
          : 'public, s-maxage=2, stale-while-revalidate=10',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `Pulse feed unavailable: ${message}` },
      { status: 502 }
    )
  }
}
