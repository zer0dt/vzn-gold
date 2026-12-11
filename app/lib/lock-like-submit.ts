import { persistBroadcastTransaction } from '@/app/lib/beef-cache'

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
  userId?: Promise<string> | string
  txidVerified?: boolean
}

/**
 * After the overlay accepts a mint, cache the raw tx and return a like-shaped
 * payload for the client cache.
 */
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

  await persistBroadcastTransaction({ txid, rawtx, verified: options.txidVerified })

  return {
    like: {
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
      mint_index: null,
      is_spent: false,
      spent_txid: null,
      created_at: new Date().toISOString(),
    },
    status: 201,
  }
}
