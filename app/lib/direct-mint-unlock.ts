import { bsv } from 'scrypt-ts'

// SigHash.ANYONECANPAY_ALL = SIGHASH_ALL (0x01) | SIGHASH_FORKID (0x40) | SIGHASH_ANYONECANPAY (0x80) = 0xc1
const SIGHASH_ANYONECANPAY_ALL =
  bsv.crypto.Signature.SIGHASH_ALL |
  bsv.crypto.Signature.SIGHASH_FORKID |
  bsv.crypto.Signature.SIGHASH_ANYONECANPAY

/**
 * Push a non-negative integer as a minimal Bitcoin Script number
 * (matching scryptlib's `Int.toASM()` / `bsv.Script.add()` minimal encoding):
 * - 0n       -> OP_0
 * - 1n..16n  -> OP_1..OP_16
 * - > 16n    -> minimal little-endian sign-magnitude push
 */
function addScriptInt(script: bsv.Script, value: bigint): void {
  if (value === BigInt(0)) {
    script.add(bsv.Opcode.OP_0)
    return
  }
  if (value >= BigInt(1) && value <= BigInt(16)) {
    script.add(bsv.Opcode.OP_1 + Number(value) - 1)
    return
  }
  const bn = bsv.crypto.BN.fromString(value.toString(10), 10)
  script.add((bn as unknown as { toScriptNumBuffer(): Buffer }).toScriptNumBuffer())
}

/**
 * Push raw hex bytes as a Bitcoin Script data push (`OP_0` for empty bytes).
 */
function addScriptBytesHex(script: bsv.Script, hex: string): void {
  if (hex.length === 0) {
    script.add(bsv.Opcode.OP_0)
    return
  }
  script.add(Buffer.from(hex, 'hex'))
}

export type DirectMintUnlockParams = {
  tx: bsv.Transaction
  inputIndex?: number
  /** Full locking script of the spent minter UTXO (including 1Color prefix). */
  lockingScript: bsv.Script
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
  /** Hex-encoded liked txid bytes (matching `toByteString(post.txid, true)`). */
  likedTxidHex: string
  /** Hex-encoded app name bytes (matching `toByteString(appName, true)`). */
  appNameHex: string
  /** 20-byte hex pubkey hash for the change output address. */
  changePkhHex: string
  /** Change output satoshis (0n when there is no change output). */
  changeAmount: bigint
}

/**
 * Direct unlocking script builder for `LockLikeMint1ColorParallel.mint` (method index 0).
 *
 * Produces byte-for-byte identical output to `scrypt-ts`'s `getUnlockingScript()`
 * without instantiating a throwaway `TestWallet` or running the sCrypt JS interpreter.
 *
 * ABI order (from `artifacts/LockLikeMint1ColorParallel.json`):
 *   lockPkh, rewardPkh, creatorPkh, lockAmount, likedTxid, appName,
 *   __scrypt_ts_txPreimage, __scrypt_ts_changeAmount, __scrypt_ts_changeAddress,
 *   <method index 0 (OP_0)>
 */
export function buildDirectMintUnlockingScript(
  params: DirectMintUnlockParams
): bsv.Script {
  const inputIndex = params.inputIndex ?? 0
  const preimage = bsv.Transaction.Sighash.sighashPreimage(
    params.tx,
    SIGHASH_ANYONECANPAY_ALL,
    inputIndex,
    params.lockingScript,
    bsv.crypto.BN.fromNumber(params.satoshis)
  )

  const script = bsv.Script.empty()
  addScriptBytesHex(script, params.lockPkhHex)
  addScriptBytesHex(script, params.rewardPkhHex)
  addScriptBytesHex(script, params.creatorPkhHex)
  addScriptInt(script, params.lockAmount)
  addScriptBytesHex(script, params.likedTxidHex)
  addScriptBytesHex(script, params.appNameHex)
  script.add(preimage)
  addScriptInt(script, params.changeAmount)
  addScriptBytesHex(script, params.changePkhHex)
  // Method selector for `mint` (ABI index 0 out of 2 public methods: mint=0, refresh=1)
  script.add(bsv.Opcode.OP_0)

  return script
}
