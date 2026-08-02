'use client'

import { P2PKH, Transaction } from '@bsv/sdk'
import type { InternalizeOutput } from '@bsv/sdk'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import { getBrc100FundingIdentity } from '@/app/lib/brc100/funding'
import {
  BRC100_FUNDING_BASKET,
  BRC100_FUNDING_KEY_ID,
  BRC100_FUNDING_PROTOCOL_ID,
  BRC100_LOCKS_BASKET,
} from '@/app/lib/brc100/constants'

export type InternalizeMintParams = {
  rawtx: string
  /** Output index of the lockup (CLTV) output. */
  lockOutputIndex: number
  /** Output index of P2PKH change back to the funding address, if any. */
  changeOutputIndex?: number
  lockAmount: number
  unlockHeight: number
  likedTxid: string
  postTxid: string
  /** Funding outpoints spent in this mint (`txid.vout` or `txid:vout`). */
  spentFundingOutpoints: string[]
}

export type InternalizeMintResult = {
  internalized: boolean
  relinquished: string[]
  errors: string[]
}

function fundingCustomInstructions(): string {
  return JSON.stringify({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    type: 'P2PKH',
  })
}

function lockCustomInstructions(params: {
  lockAmount: number
  unlockHeight: number
  likedTxid: string
  postTxid: string
}): string {
  return JSON.stringify({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    type: 'lockup',
    lockAmount: params.lockAmount,
    unlockHeight: params.unlockHeight,
    likedTxid: params.likedTxid,
    postTxid: params.postTxid,
  })
}

function toOutpointDot(outpoint: string): string {
  return outpoint.includes(':') ? outpoint.replace(':', '.') : outpoint
}

function hexToBytes(hex: string): number[] {
  const clean = hex.trim().replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid AtomicBEEF hex from beef-cache')
  }
  const bytes: number[] = []
  for (let i = 0; i < clean.length; i += 2) {
    bytes.push(parseInt(clean.slice(i, i + 2), 16))
  }
  return bytes
}

/**
 * wallet-toolbox `internalizeAction` runs Beef.verify(chainTracker) — partial
 * AtomicBEEF from bare hex (`toAtomicBEEF(true)`) is rejected as
 * "must be valid AtomicBEEF". Build a full AtomicBEEF (parents + BUMPs) via
 * the same beef-cache path used for overlay submit.
 */
async function buildVerifiedAtomicBeef(
  rawtx: string,
  txidHint?: string
): Promise<number[]> {
  const txid =
    txidHint && /^[0-9a-f]{64}$/i.test(txidHint)
      ? txidHint.toLowerCase()
      : Transaction.fromHex(rawtx).id('hex')

  // Prefer GET-by-txid when the mint is already indexed; fall back to POST rawtx.
  try {
    const getRes = await fetch(`/api/beef-cache?txid=${encodeURIComponent(txid)}`)
    if (getRes.ok) {
      const data = (await getRes.json()) as { beef?: string; error?: string }
      if (typeof data.beef === 'string' && data.beef.length > 8) {
        return hexToBytes(data.beef)
      }
    }
  } catch {
    // fall through to POST
  }

  const postRes = await fetch('/api/beef-cache', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawtx }),
  })
  const postData = (await postRes.json().catch(() => ({}))) as {
    beef?: string
    error?: string
  }
  if (!postRes.ok || typeof postData.beef !== 'string') {
    throw new Error(
      postData.error ||
        `Failed to build AtomicBEEF for internalize (${postRes.status})`
    )
  }
  return hexToBytes(postData.beef)
}

/**
 * After a successful LockLikeMint:
 * - basket-insert change → `vzn mint funding`
 * - basket-insert lockup → `vzn locks`
 * - relinquish spent Prepare-UTXO funding outs (mint didn't go through createAction)
 */
export async function internalizeBrc100MintResults(
  params: InternalizeMintParams
): Promise<InternalizeMintResult> {
  const errors: string[] = []
  const relinquished: string[] = []
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const sdkTx = Transaction.fromHex(params.rawtx)
  const outputCount = sdkTx.outputs.length
  const outputs: InternalizeOutput[] = []

  if (
    params.lockOutputIndex < 0 ||
    params.lockOutputIndex >= outputCount
  ) {
    errors.push(`Invalid lock output index ${params.lockOutputIndex}`)
  } else {
    outputs.push({
      outputIndex: params.lockOutputIndex,
      protocol: 'basket insertion',
      insertionRemittance: {
        basket: BRC100_LOCKS_BASKET,
        customInstructions: lockCustomInstructions({
          lockAmount: params.lockAmount,
          unlockHeight: params.unlockHeight,
          likedTxid: params.likedTxid,
          postTxid: params.postTxid,
        }),
        tags: ['lock', `height:${params.unlockHeight}`],
      },
    })
  }

  if (
    typeof params.changeOutputIndex === 'number' &&
    params.changeOutputIndex >= 0 &&
    params.changeOutputIndex < outputCount
  ) {
    outputs.push({
      outputIndex: params.changeOutputIndex,
      protocol: 'basket insertion',
      insertionRemittance: {
        basket: BRC100_FUNDING_BASKET,
        customInstructions: fundingCustomInstructions(),
        tags: ['change'],
      },
    })
  }

  let internalized = false
  if (outputs.length > 0) {
    try {
      const atomicBeef = await buildVerifiedAtomicBeef(
        params.rawtx,
        sdkTx.id('hex')
      )
      await wallet.internalizeAction({
        description: 'VZN lock-like mint',
        tx: atomicBeef,
        labels: ['vzn', 'locklikemint', params.postTxid.slice(0, 64)],
        outputs,
        seekPermission: true,
      })
      internalized = true
      console.log('[brc100] internalized mint outputs', {
        lockOutputIndex: params.lockOutputIndex,
        changeOutputIndex: params.changeOutputIndex,
        outputCount: outputs.length,
        atomicBeefBytes: atomicBeef.length,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`internalizeAction: ${message}`)
      console.warn('[brc100] internalizeAction failed:', error)
    }
  }

  for (const rawOutpoint of params.spentFundingOutpoints) {
    const outpoint = toOutpointDot(rawOutpoint)
    try {
      await wallet.relinquishOutput({
        basket: BRC100_FUNDING_BASKET,
        output: outpoint,
      })
      relinquished.push(outpoint)
    } catch (error) {
      // Already spent / not tracked is fine — don't fail the mint.
      console.warn('[brc100] relinquishOutput skipped:', outpoint, error)
    }
  }

  return { internalized, relinquished, errors }
}

export type FinalizeBrc100UnlockParams = {
  rawtx: string
  /** Lock outpoints spent in the unlock (`txid.vout`). */
  spentLockOutpoints: string[]
  /** P2PKH receive output index (usually 0 for vault batch unlock). */
  receiveOutputIndex?: number
}

/**
 * After a vault unlock: put unlocked sats back in `vzn mint funding` and drop
 * spent lockups from `vzn locks` so later Prepare / Sweep stay accurate.
 */
export async function finalizeBrc100Unlock(
  params: FinalizeBrc100UnlockParams
): Promise<InternalizeMintResult> {
  const errors: string[] = []
  const relinquished: string[] = []
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const sdkTx = Transaction.fromHex(params.rawtx)
  const receiveOutputIndex =
    typeof params.receiveOutputIndex === 'number' ? params.receiveOutputIndex : 0

  let internalized = false
  if (
    receiveOutputIndex >= 0 &&
    receiveOutputIndex < sdkTx.outputs.length
  ) {
    try {
      const atomicBeef = await buildVerifiedAtomicBeef(
        params.rawtx,
        sdkTx.id('hex')
      )
      await wallet.internalizeAction({
        description: 'VZN vault unlock',
        tx: atomicBeef,
        labels: ['vzn', 'unlock'],
        outputs: [
          {
            outputIndex: receiveOutputIndex,
            protocol: 'basket insertion',
            insertionRemittance: {
              basket: BRC100_FUNDING_BASKET,
              customInstructions: fundingCustomInstructions(),
              tags: ['unlock'],
            },
          },
        ],
        seekPermission: true,
      })
      internalized = true
      console.log('[brc100] internalized unlock receive', {
        receiveOutputIndex,
        atomicBeefBytes: atomicBeef.length,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`internalizeAction: ${message}`)
      console.warn('[brc100] unlock internalizeAction failed:', error)
    }
  } else {
    errors.push(`Invalid receive output index ${receiveOutputIndex}`)
  }

  for (const rawOutpoint of params.spentLockOutpoints) {
    const outpoint = toOutpointDot(rawOutpoint)
    try {
      await wallet.relinquishOutput({
        basket: BRC100_LOCKS_BASKET,
        output: outpoint,
      })
      relinquished.push(outpoint)
    } catch (error) {
      console.warn('[brc100] relinquish lock skipped:', outpoint, error)
    }
  }

  return { internalized, relinquished, errors }
}

/**
 * Locate lock + change indexes on a bitcore-style mint tx.
 * Lock = large non-P2PKH script with lockAmount sats.
 * Change = marked `_changeIndex`, else last P2PKH to fundingAddress.
 */
export function findMintOutputIndexes(
  builtTx: {
    outputs: Array<{ satoshis: number; script: { isPublicKeyHashOut?: () => boolean; toHex: () => string } }>
    _changeIndex?: number
  },
  lockAmount: number,
  fundingAddressScriptHex: string
): { lockOutputIndex: number; changeOutputIndex?: number } {
  const changeFromTx =
    typeof builtTx._changeIndex === 'number' ? builtTx._changeIndex : undefined

  let lockOutputIndex = -1
  let changeOutputIndex = changeFromTx

  for (let i = 0; i < builtTx.outputs.length; i += 1) {
    const output = builtTx.outputs[i]
    const scriptHex = output.script.toHex()
    const isP2pkh =
      typeof output.script.isPublicKeyHashOut === 'function'
        ? output.script.isPublicKeyHashOut()
        : scriptHex === fundingAddressScriptHex

    if (
      lockOutputIndex < 0 &&
      output.satoshis === lockAmount &&
      !isP2pkh &&
      scriptHex.length > 400
    ) {
      lockOutputIndex = i
    }

    if (
      changeOutputIndex === undefined &&
      scriptHex === fundingAddressScriptHex
    ) {
      changeOutputIndex = i
    }
  }

  if (lockOutputIndex < 0) {
    throw new Error('Could not locate lockup output in mint transaction')
  }

  return { lockOutputIndex, changeOutputIndex }
}

/** Find lock + change on an @bsv/sdk Transaction (for import-by-txid). */
export function findMintOutputIndexesFromSdkTx(
  tx: Transaction,
  fundingAddressScriptHex: string
): { lockOutputIndex: number; changeOutputIndex?: number; lockAmount: number } {
  let lockOutputIndex = -1
  let changeOutputIndex: number | undefined
  let lockAmount = 0

  for (let i = 0; i < tx.outputs.length; i += 1) {
    const output = tx.outputs[i]
    const scriptHex = output.lockingScript.toHex()
    const satoshis = Number(output.satoshis ?? 0)
    const isFundingP2pkh = scriptHex === fundingAddressScriptHex

    if (isFundingP2pkh) {
      changeOutputIndex = i
      continue
    }

    // Lockup template is a large non-P2PKH script; prefer the largest such output.
    if (scriptHex.length > 400) {
      if (lockOutputIndex < 0 || satoshis > lockAmount) {
        lockOutputIndex = i
        lockAmount = satoshis
      }
    }
  }

  if (lockOutputIndex < 0) {
    throw new Error('Could not locate lockup output in mint transaction')
  }

  return { lockOutputIndex, changeOutputIndex, lockAmount }
}

/**
 * Pull unlock height from the lock script template:
 * … OP_PUSH20 <pkh> OP_PUSH3 <lockUntilLE> …
 */
export function extractUnlockHeightFromLockScript(
  scriptHex: string,
  pkhHex: string
): number | undefined {
  const marker = `14${pkhHex.toLowerCase()}03`
  const idx = scriptHex.toLowerCase().indexOf(marker)
  if (idx < 0) return undefined
  const start = idx + marker.length
  const bytes = scriptHex.slice(start, start + 6)
  if (bytes.length < 6) return undefined
  const b0 = parseInt(bytes.slice(0, 2), 16)
  const b1 = parseInt(bytes.slice(2, 4), 16)
  const b2 = parseInt(bytes.slice(4, 6), 16)
  if ([b0, b1, b2].some((b) => Number.isNaN(b))) return undefined
  return b0 | (b1 << 8) | (b2 << 16)
}

function normalizeTxid(txid: string): string {
  const trimmed = txid.trim().toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(trimmed)) {
    throw new Error('Enter a valid 64-character transaction id')
  }
  return trimmed
}

async function fetchRawTxHex(txid: string): Promise<string> {
  const response = await fetch(
    `https://api.whatsonchain.com/v1/bsv/main/tx/${txid}/hex`
  )
  if (!response.ok) {
    throw new Error(`Failed to fetch tx ${txid.slice(0, 8)}… (${response.status})`)
  }
  const hex = (await response.text()).trim()
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length < 20) {
    throw new Error('WhatsOnChain returned an invalid transaction hex')
  }
  return hex
}

export type ImportMintByTxidResult = InternalizeMintResult & {
  txid: string
  lockOutputIndex: number
  changeOutputIndex?: number
  lockAmount: number
  unlockHeight: number
}

/**
 * Retroactively basket-insert lock (+ optional change) from a past mint txid.
 * Does not relinquish funding outs (unknown after the fact unless caller passes them).
 */
export async function importMintByTxid(
  txidInput: string
): Promise<ImportMintByTxidResult> {
  const txid = normalizeTxid(txidInput)
  const funding = await getBrc100FundingIdentity()
  const fundingScriptHex = new P2PKH().lock(funding.address).toHex()

  const rawtx = await fetchRawTxHex(txid)
  const sdkTx = Transaction.fromHex(rawtx)
  if (sdkTx.id('hex') !== txid) {
    throw new Error('Fetched transaction id does not match the requested txid')
  }

  const { lockOutputIndex, changeOutputIndex, lockAmount } =
    findMintOutputIndexesFromSdkTx(sdkTx, fundingScriptHex)

  const lockScriptHex = sdkTx.outputs[lockOutputIndex].lockingScript.toHex()
  const unlockHeight =
    extractUnlockHeightFromLockScript(lockScriptHex, funding.pkhHex) ??
    (Number(sdkTx.lockTime) || 0)

  const result = await internalizeBrc100MintResults({
    rawtx,
    lockOutputIndex,
    changeOutputIndex,
    lockAmount,
    unlockHeight,
    likedTxid: txid,
    postTxid: txid,
    spentFundingOutpoints: [],
  })

  return {
    ...result,
    txid,
    lockOutputIndex,
    changeOutputIndex,
    lockAmount,
    unlockHeight,
  }
}
