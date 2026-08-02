import { NextResponse } from 'next/server'

import { loadMinterTree } from '@/app/lib/overlay/bsv21-minter-tree'
import {
  getCachedMinterTree,
  saveCachedMinterTree,
} from '@/app/lib/overlay/minter-tree-cache'
import type { MintTreeResponse } from '@/app/tree/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Serve the LLM21 fractal tree.
 *
 * Default: Supabase cache (`llm21_minter_trees`) — fast.
 * `?refresh=1`: rebuild from overlay history and upsert cache.
 * Cache miss also rebuilds from overlay.
 */
export async function GET(request: Request) {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!originId) {
    return NextResponse.json(
      { error: 'NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured' },
      { status: 500 }
    )
  }

  const { searchParams } = new URL(request.url)
  const refresh =
    searchParams.get('refresh') === '1' ||
    searchParams.get('refresh') === 'true'

  try {
    if (!refresh) {
      const cached = await getCachedMinterTree(originId)
      if (cached) {
        return NextResponse.json({
          ...cached,
          likesByBranchId: {},
        } satisfies MintTreeResponse)
      }
    }

    const tree = await loadMinterTree(originId)
    const response: MintTreeResponse = {
      ...tree,
      likesByBranchId: {},
    }

    try {
      await saveCachedMinterTree(response)
    } catch (cacheError) {
      console.warn('[minters/tree] cache upsert failed', cacheError)
    }

    return NextResponse.json(response)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
