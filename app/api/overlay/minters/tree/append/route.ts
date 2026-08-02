import { NextResponse } from 'next/server'

import { appendMintToCachedTree } from '@/app/lib/overlay/append-mint-to-tree'
import type { MintTreeResponse } from '@/app/tree/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Incrementally append one LockLikeMint spend to the cached fractal tree.
 * Used by tree realtime + like submit so we don't rebuild full overlay history.
 *
 * Body/query: mintTxid (required), parentOutputId (optional `txid_vout`)
 */
export async function POST(request: Request) {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return NextResponse.json(
      { error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' },
      { status: 500 }
    )
  }

  let body: Record<string, unknown> = {}
  try {
    const parsed = await request.json()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>
    }
  } catch {
    // allow query-only
  }

  const { searchParams } = new URL(request.url)
  const mintTxid =
    (typeof body.mintTxid === 'string' && body.mintTxid) ||
    searchParams.get('mintTxid') ||
    ''
  const parentOutputId =
    (typeof body.parentOutputId === 'string' && body.parentOutputId) ||
    searchParams.get('parentOutputId') ||
    null

  if (!/^[0-9a-f]{64}$/i.test(mintTxid.trim())) {
    return NextResponse.json(
      { error: 'mintTxid must be a 64-char hex txid' },
      { status: 400 }
    )
  }

  try {
    const tree = await appendMintToCachedTree({
      originId,
      mintTxid: mintTxid.trim(),
      parentOutputId,
    })
    return NextResponse.json({
      ...tree,
      likesByBranchId: {},
    } satisfies MintTreeResponse)
  } catch (error) {
    console.error('[minters/tree/append]', error)
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
