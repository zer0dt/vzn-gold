import type { Transaction, UnlockingScript } from '@bsv/sdk'
import { LockLikeMint1ColorParallelRunar } from '@/src/contracts/LockLikeMint1ColorParallelRunar'

export type DirectMintUnlockParams = {
  tx: Transaction
  inputIndex?: number
  /** Full locking script hex of the spent minter UTXO (including 1Color prefix). */
  lockingScriptHex: string
  /** Satoshi value of the spent minter UTXO (always 1 sat for 1Color minters). */
  satoshis: number
  /** 20-byte hex pubkey hash receiving the locked sats. */
  lockPkhHex: string
  /** 20-byte hex pubkey hash receiving the minted 1Color token reward. */
  rewardPkhHex: string
  /** 20-byte hex pubkey hash receiving the creator BSV fee. */
  creatorPkhHex: string
  /** Locked satoshi amount (bigint). */
  lockAmount: bigint
  /** Hex-encoded liked txid bytes (UTF-8 hex of post txid). */
  likedTxidHex: string
  /** Hex-encoded app name bytes (UTF-8 hex of app name). */
  appNameHex: string
  /** 20-byte hex pubkey hash for the change output address. */
  changePkhHex: string
  /** Change output satoshis (0n when there is no change output). */
  changeAmount: bigint
}

/**
 * Direct unlocking script builder for `LockLikeMint1ColorParallelRunar.mint` (method index 0).
 */
export function buildDirectMintUnlockingScript(
  params: DirectMintUnlockParams
): UnlockingScript {
  return LockLikeMint1ColorParallelRunar.buildDirectMintUnlockingScript({
    tx: params.tx,
    inputIndex: params.inputIndex ?? 0,
    lockingScriptHex: params.lockingScriptHex,
    satoshis: params.satoshis,
    lockPkhHex: params.lockPkhHex,
    rewardPkhHex: params.rewardPkhHex,
    creatorPkhHex: params.creatorPkhHex,
    lockAmount: params.lockAmount,
    likedTxidHex: params.likedTxidHex,
    appNameHex: params.appNameHex,
    changePkhHex: params.changePkhHex,
    changeAmount: params.changeAmount,
  })
}
