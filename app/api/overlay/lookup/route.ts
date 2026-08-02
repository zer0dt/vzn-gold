import { NextResponse } from 'next/server'

import {
  enrichLlm21LookupOutput,
  fetchLlm21LookupPage,
  type OverlayLookupOutput,
} from '@/app/lib/overlay/llm21-mint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)

  const query = {
    postTxid: searchParams.get('postTxid') ?? undefined,
    txid: searchParams.get('txid') ?? undefined,
    limit: searchParams.get('limit') ? Number(searchParams.get('limit')) : 25,
    skip: searchParams.get('skip') ? Number(searchParams.get('skip')) : 0,
    sortOrder: (searchParams.get('order') === 'asc' ? 'asc' : 'desc') as
      | 'asc'
      | 'desc',
  }

  try {
    const { status, outputs, raw } = await fetchLlm21LookupPage(query)

    if (outputs.length > 0 || (raw && typeof raw === 'object')) {
      const base =
        raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
      // Prefer freshly enriched outputs; fall back if upstream had none.
      const responseOutputs =
        outputs.length > 0
          ? outputs
          : Array.isArray(base.outputs)
            ? (base.outputs as OverlayLookupOutput[]).map(enrichLlm21LookupOutput)
            : []
      return NextResponse.json(
        { ...base, outputs: responseOutputs },
        { status }
      )
    }

    return NextResponse.json(raw, { status })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json(
      { error: `overlay unreachable: ${message}` },
      { status: 502 }
    )
  }
}
