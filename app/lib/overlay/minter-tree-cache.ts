import type { MintTreeResponse } from '@/app/tree/types'
import { createServiceRoleClient } from '@/utils/supabase/server'

function isMintTreePayload(value: unknown): value is MintTreeResponse {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.originId === 'string' &&
    typeof record.rootId === 'string' &&
    Array.isArray(record.outputs) &&
    Array.isArray(record.transactions) &&
    record.stats != null &&
    typeof record.stats === 'object'
  )
}

/** Read cached tree JSON for an origin. Returns null on miss / corrupt row. */
export async function getCachedMinterTree(
  originId: string
): Promise<MintTreeResponse | null> {
  const supabase = createServiceRoleClient()
  const { data, error } = await supabase
    .from('llm21_minter_trees')
    .select('payload')
    .eq('origin_id', originId)
    .maybeSingle()

  if (error || !data?.payload) return null
  if (!isMintTreePayload(data.payload)) return null

  return {
    ...data.payload,
    likesByBranchId: data.payload.likesByBranchId ?? {},
  }
}

/** Upsert full tree response for fast subsequent /tree loads. */
export async function saveCachedMinterTree(
  tree: MintTreeResponse
): Promise<void> {
  const supabase = createServiceRoleClient()
  const now = new Date().toISOString()
  const { error } = await supabase.from('llm21_minter_trees').upsert(
    {
      origin_id: tree.originId,
      payload: {
        ...tree,
        likesByBranchId: {},
      },
      output_count: tree.stats.outputCount,
      spent_output_count: tree.stats.spentOutputCount,
      live_output_count: tree.stats.liveOutputCount,
      max_depth: tree.stats.maxDepth,
      liked_branch_count: tree.stats.likedBranchCount,
      refreshed_at: now,
      updated_at: now,
    },
    { onConflict: 'origin_id' }
  )

  if (error) {
    throw new Error(`Failed to cache minter tree: ${error.message}`)
  }
}
