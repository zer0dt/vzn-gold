import { persistBroadcastTransaction } from '@/app/lib/beef-cache'
import { appendMintToCachedTree } from '@/app/lib/overlay/append-mint-to-tree'
import { ensurePostRow } from '@/app/lib/overlay/mirror-post'
import { createServiceRoleClient } from '@/utils/supabase/server'

export type SubmitLockLikeRequest = {
  txid?: unknown
  rawtx?: unknown
  contractId?: unknown
  contractInputTxid?: unknown
  contractInputVout?: unknown
  contractOutputVout?: unknown
  postTxid?: unknown
  satsAmount?: unknown
  blocksLocked?: unknown
  blockHeight?: unknown
  unlockHeight?: unknown
  rewardAmount?: unknown
}

export type PersistedLockLike = {
  like: { txid: string } & Record<string, unknown>
  status: number
}

export class LockLikeSubmitError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'LockLikeSubmitError'
    this.status = status
  }
}

function asNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new LockLikeSubmitError(`Missing ${fieldName}`, 400)
  }

  return value.trim()
}

function asInteger(value: unknown, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new LockLikeSubmitError(`Invalid ${fieldName}`, 400)
  }

  return value
}

function asNullableInteger(value: unknown, fieldName: string): number | null {
  if (value === null || value === undefined) {
    return null
  }

  return asInteger(value, fieldName)
}

export async function getAuthenticatedUserId(): Promise<string> {
  const { getSessionUser } = await import('@/app/lib/auth/session')
  const session = await getSessionUser()

  if (!session) {
    throw new LockLikeSubmitError('Unauthorized', 401)
  }

  return session.id
}

export type PersistLockLikeOptions = {
  /**
   * Pre-resolved authenticated user id. Callers on the mint path start this Supabase round
   * trip alongside BEEF assembly and overlay submit so it is already settled by the time the
   * insert runs.
   */
  userId?: Promise<string> | string
}

export async function persistLockLikeForCurrentUser(
  body: SubmitLockLikeRequest,
  options: PersistLockLikeOptions = {}
): Promise<PersistedLockLike> {
  const userId = await (options.userId ?? getAuthenticatedUserId())
  const txid = asNonEmptyString(body.txid, 'txid')
  const rawtx = asNonEmptyString(body.rawtx, 'rawtx')
  const contractId = asNonEmptyString(body.contractId, 'contractId')
  const contractInputTxid = asNonEmptyString(body.contractInputTxid, 'contractInputTxid')
  const contractInputVout = asInteger(body.contractInputVout, 'contractInputVout')
  const contractOutputVout = asNullableInteger(body.contractOutputVout, 'contractOutputVout')
  const postTxid = asNonEmptyString(body.postTxid, 'postTxid')
  const satsAmount = asInteger(body.satsAmount, 'satsAmount')
  const blocksLocked = asInteger(body.blocksLocked, 'blocksLocked')
  const blockHeight = asInteger(body.blockHeight, 'blockHeight')
  const unlockHeight = asInteger(body.unlockHeight, 'unlockHeight')
  const rewardAmount = asNullableInteger(body.rewardAmount, 'rewardAmount')

  if (contractInputVout < 0 || (contractOutputVout !== null && contractOutputVout < 0)) {
    throw new LockLikeSubmitError('Invalid contract output index', 400)
  }

  if (satsAmount <= 0 || blocksLocked <= 0 || unlockHeight <= blockHeight) {
    throw new LockLikeSubmitError('Invalid lock parameters', 400)
  }

  // `likes.post_txid` is a foreign key onto `posts.txid`, so a post that exists only on
  // chain has to be mirrored into Postgres before the insert or it fails with 23503.
  const [, postExists] = await Promise.all([
    persistBroadcastTransaction({ txid, rawtx }),
    ensurePostRow(postTxid),
  ])

  if (!postExists) {
    throw new LockLikeSubmitError('Post not found in Postgres or on the overlay', 404)
  }

  const serviceSupabase = createServiceRoleClient()
  const selectColumns = `* , liker_profile:profiles!likes_user_id_fkey (username, avatar_url, bap_id)`
  const insertPayload = {
    txid,
    contract_id: contractId,
    contract_input_txid: contractInputTxid,
    contract_input_vout: contractInputVout,
    contract_output_vout: contractOutputVout,
    post_txid: postTxid,
    user_id: userId,
    sats_amount: satsAmount,
    blocks_locked: blocksLocked,
    block_height: blockHeight,
    unlock_height: unlockHeight,
    reward_amount: rewardAmount,
    is_spent: false,
  }
  const { data, error } = await serviceSupabase
    .from('likes')
    .insert(insertPayload)
    .select(selectColumns)
    .single()

  if (!error && data) {
    // Keep fractal tree cache current without a full overlay rebuild.
    void appendMintToCachedTree({
      originId: contractId,
      mintTxid: txid,
      parentOutputId: `${contractInputTxid}_${contractInputVout}`,
    }).catch((cacheError) => {
      console.warn('[lock-like-submit] tree cache append failed', cacheError)
    })
    return { like: data, status: 201 }
  }

  if (error?.code === '23505') {
    const { data: existing, error: existingError } = await serviceSupabase
      .from('likes')
      .select(selectColumns)
      .eq('txid', txid)
      .single()

    if (!existingError && existing) {
      return { like: existing, status: 200 }
    }
  }

  if (error?.code === '23503') {
    throw new LockLikeSubmitError('Post not found in Postgres or on the overlay', 404)
  }

  throw new LockLikeSubmitError(error?.message || 'Failed to persist like', error?.code === '23505' ? 409 : 500)
}
