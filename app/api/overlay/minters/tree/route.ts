import { NextResponse } from 'next/server'

import { loadMinterTree } from '@/app/lib/overlay/bsv21-minter-tree'
import type { MintTreeResponse } from '@/app/tree/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Serve the LLM21 fractal tree, rebuilt from BSV-21 overlay history on every request. */
export async function GET() {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return NextResponse.json(
      { error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' },
      { status: 500 }
    )
  }

  try {
    const tree = await loadMinterTree(originId)
    return NextResponse.json({ ...tree, likesByBranchId: {} } satisfies MintTreeResponse)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
