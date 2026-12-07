'use client'

import { P2PKH, Transaction } from '@bsv/sdk'
import type { InternalizeOutput } from '@bsv/sdk'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import {
  getBrc100FundingIdentity,
  retryDirectSweepInternalize,
  savePendingDirectSweep,
  type PendingDirectSweepRecord,
} from '@/app/lib/brc100/funding'
import {
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
  BRC100_FUNDING_BASKET,
  BRC100_FUNDING_KEY_ID,
  BRC100_FUNDING_PROTOCOL_ID,
  BRC100_LOCKS_BASKET,
  BRC100_TOKENS_BASKET,
} from '@/app/lib/brc100/constants'
import { pkhHexFromAddressPublicKey } from '@/app/lib/brc100/mint'
import { decodeBrc162 } from '@/app/lib/brc162'

export type InternalizeMintParams = {
  rawtx: string
  /** Output index of the lockup (CLTV) output. */
  lockOutputIndex: number
  /** Output index of P2PKH change back to the funding address, if any. */
  changeOutputIndex?: number
  lockAmount: number
  unlockHeight: number
  likedTxid: string
  /** Funding outpoints spent in this mint (`txid.vout` or `txid:vout`). */
  spentFundingOutpoints: string[]
  /** Token origin ID minted by this lock-like (`<txid>_<vout>`). */
  tokenId?: string
  /**
   * PKH the reward transfer pays. That output is the minted VZN; it has to
   * land in basket `bsv21` or HandCash Collectables never lists it.
   */
  rewardPkhHex?: string
  rewardSym?: string
  /** Fires once, immediately before the first wallet permission in this mint. */
  onWalletPrompt?: () => void
}

export type MintRewardOutput = {
  outputIndex: number
  tokenId: string
  amt: string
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
  tokenId?: string
}): string {
  const tokenId = params.tokenId?.trim()
  return JSON.stringify({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    type: 'lockup',
    lockAmount: params.lockAmount,
    unlockHeight: params.unlockHeight,
    likedTxid: params.likedTxid,
    ...(tokenId ? { tokenId } : {}),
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

const TRANSFER_JSON =
  /\{"p":"bsv-20","op":"transfer","id":"([0-9a-fA-F]{64}_\d+)","amt":"(\d+)"\}/

/**
 * The reward is the 1-sat token output paying `rewardPkhHex`: a JSON transfer
 * inscription on the legacy origin, a BRC-162 value prefix on the new one.
 * Minter successors carry the token too, but they are not P2PKH to the owner,
 * so they stay out of the wallet's token basket.
 */
export function findMintRewardOutput(
  tx: Transaction,
  rewardPkhHex: string
): MintRewardOutput | null {
  const pkh = rewardPkhHex.trim().toLowerCase()
  if (!/^[0-9a-f]{40}$/.test(pkh)) return null
  const p2pkhSuffix = `76a914${pkh}88ac`

  for (let i = 0; i < tx.outputs.length; i += 1) {
    const output = tx.outputs[i]
    if (Number(output.satoshis ?? 0) !== 1) continue
    const scriptHex = output.lockingScript.toHex().toLowerCase()
    if (!scriptHex.endsWith(p2pkhSuffix)) continue
    const binary = decodeBrc162(scriptHex)
    if (binary) {
      if (binary.tokenId && binary.restHex === p2pkhSuffix) {
        return { outputIndex: i, tokenId: binary.tokenId, amt: binary.amt }
      }
      continue
    }
    let ascii = ''
    try {
      ascii = Buffer.from(scriptHex, 'hex').toString('utf8')
    } catch {
      continue
    }
    const match = TRANSFER_JSON.exec(ascii)
    if (!match) continue
    return {
      outputIndex: i,
      tokenId: match[1].toLowerCase(),
      amt: match[2],
    }
  }
  return null
}

function rewardCustomInstructions(reward: MintRewardOutput, sym: string): string {
  return JSON.stringify({
    p: 'bsv-20',
    op: 'transfer',
    id: reward.tokenId,
    amt: reward.amt,
    sym,
  })
}

function rewardTags(reward: MintRewardOutput, sym: string): string[] {
  return [
    'bsv21',
    `bsv21:${reward.tokenId}`,
    `amt:${reward.amt}`,
    'op:transfer',
    `sym:${sym.toLowerCase()}`,
  ]
}

async function resolveRewardPkhHex(explicit?: string): Promise<string | undefined> {
  const given = explicit?.trim().toLowerCase()
  if (given && /^[0-9a-f]{40}$/.test(given)) return given
  try {
    const wallet = getBrc100WalletClient()
    const { publicKey } = await wallet.getPublicKey({
      protocolID: BRC100_BAP_PROTOCOL_ID,
      keyID: BRC100_BAP_KEY_ID,
      counterparty: 'self',
      forSelf: true,
    })
    return pkhHexFromAddressPublicKey(publicKey)
  } catch (error) {
    console.warn('[brc100] reward address lookup skipped:', error)
    return undefined
  }
}

/**
 * After a successful LockLikeMint:
 * - basket-insert the minted VZN reward → `bsv21` (HandCash Collectables)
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
  const rewardSym = (params.rewardSym?.trim() || 'VZN').slice(0, 32)
  const rewardPkhHex = await resolveRewardPkhHex(params.rewardPkhHex)
  const reward = rewardPkhHex ? findMintRewardOutput(sdkTx, rewardPkhHex) : null

  if (reward && reward.outputIndex < outputCount) {
    outputs.push({
      outputIndex: reward.outputIndex,
      protocol: 'basket insertion',
      insertionRemittance: {
        basket: BRC100_TOKENS_BASKET,
        customInstructions: rewardCustomInstructions(reward, rewardSym),
        tags: rewardTags(reward, rewardSym),
      },
    })
  } else if (rewardPkhHex) {
    errors.push('Could not locate the minted VZN reward output')
  }

  const resolvedTokenId = params.tokenId?.trim() || reward?.tokenId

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
          tokenId: resolvedTokenId,
        }),
        tags: [
          'lock',
          `height:${params.unlockHeight}`,
          ...(resolvedTokenId ? [`token:${resolvedTokenId}`] : []),
        ],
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
  let walletPrompted = false
  const noteWalletPrompt = () => {
    if (walletPrompted) return
    walletPrompted = true
    params.onWalletPrompt?.()
  }
  if (outputs.length > 0) {
    let atomicBeef: number[]
    try {
      atomicBeef = await buildVerifiedAtomicBeef(params.rawtx, sdkTx.id('hex'))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`internalizeAction: ${message}`)
      atomicBeef = []
    }

    const rewardOutput = reward
      ? outputs.filter((output) => output.outputIndex === reward.outputIndex)
      : []
    const bookkeeping = outputs.filter(
      (output) => output.outputIndex !== reward?.outputIndex
    )
    const amtLabel =
      reward &&
      /^\d+$/.test(reward.amt) &&
      BigInt(reward.amt) <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(reward.amt).toLocaleString()
        : reward?.amt

    // The token insert is its own approval. A later failure tracking the
    // lock must not drop the minted balance out of Collectables.
    if (atomicBeef.length > 0 && rewardOutput.length > 0 && reward && amtLabel) {
      try {
        noteWalletPrompt()
        await wallet.internalizeAction({
          description: `Receive ${amtLabel} ${rewardSym} into Collectables`,
          tx: atomicBeef,
          labels: ['vzn', 'locklikemint', 'bsv21', params.likedTxid.slice(0, 64)],
          outputs: rewardOutput,
          seekPermission: true,
        })
        internalized = true
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push(`internalizeAction: ${message}`)
        console.warn('[brc100] token internalizeAction failed:', error)
      }
    }

    if (atomicBeef.length > 0 && bookkeeping.length > 0) {
      try {
        noteWalletPrompt()
        await wallet.internalizeAction({
          description: 'Track the VZN lock and leftover mint change',
          tx: atomicBeef,
          labels: ['vzn', 'locklikemint', params.likedTxid.slice(0, 64)],
          outputs: bookkeeping,
          seekPermission: true,
        })
        internalized = true
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push(`internalizeAction: ${message}`)
        console.warn('[brc100] lock internalizeAction failed:', error)
      }
    }

    if (internalized) {
      console.log('[brc100] internalized mint outputs', {
        lockOutputIndex: params.lockOutputIndex,
        changeOutputIndex: params.changeOutputIndex,
        rewardOutputIndex: reward?.outputIndex,
        rewardAmt: reward?.amt,
        outputCount: outputs.length,
        atomicBeefBytes: atomicBeef.length,
      })
    }
  }

  for (const rawOutpoint of params.spentFundingOutpoints) {
    const outpoint = toOutpointDot(rawOutpoint)
    try {
      noteWalletPrompt()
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
  /**
   * When provided, credit the main BRC-100 wallet via BRC-29 `wallet payment`
   * instead of inserting unlocked sats into `vzn mint funding`.
   */
  walletPayment?: {
    derivationPrefix: string
    derivationSuffix: string
    senderIdentityKey: string
    beefHex?: string
  }
}

/**
 * After a vault unlock: credit unlocked sats (to the main BRC-100 wallet via
 * BRC-29 `wallet payment` when `walletPayment` is provided, or back into
 * `vzn mint funding` otherwise) and drop spent lockups from `vzn locks`.
 */
export async function finalizeBrc100Unlock(
  params: FinalizeBrc100UnlockParams
): Promise<InternalizeMintResult> {
  const errors: string[] = []
  const relinquished: string[] = []
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const sdkTx = Transaction.fromHex(params.rawtx)
  const txid = sdkTx.id('hex')
  const receiveOutputIndex =
    typeof params.receiveOutputIndex === 'number' ? params.receiveOutputIndex : 0

  let internalized = false
  if (
    receiveOutputIndex >= 0 &&
    receiveOutputIndex < sdkTx.outputs.length
  ) {
    if (params.walletPayment) {
      const outputSatoshis = Number(
        sdkTx.outputs[receiveOutputIndex]?.satoshis ?? 0
      )
      const pendingRecord: PendingDirectSweepRecord = {
        txid,
        derivationPrefix: params.walletPayment.derivationPrefix,
        derivationSuffix: params.walletPayment.derivationSuffix,
        senderIdentityKey: params.walletPayment.senderIdentityKey,
        satoshis: outputSatoshis,
        createdAt: Date.now(),
      }
      // Persist derivation remittance BEFORE internalizing so a dismissed prompt never strands funds.
      savePendingDirectSweep(pendingRecord)
      try {
        await retryDirectSweepInternalize(
          pendingRecord,
          params.walletPayment.beefHex,
          'Sweep VZN unlocks to main wallet',
          {
            labels: ['vzn', 'unlock', 'sweep'],
            outputIndex: receiveOutputIndex,
          }
        )
        internalized = true
        console.log('[brc100] internalized unlock to main wallet', {
          txid,
          receiveOutputIndex,
          outputSatoshis,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        errors.push(`internalizeAction: ${message}`)
        console.warn('[brc100] unlock wallet payment internalizeAction failed:', error)
      }
    } else {
      try {
        const atomicBeef = await buildVerifiedAtomicBeef(params.rawtx, txid)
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
  try {
    const local = await fetch(`/api/tx/${encodeURIComponent(txid)}/hex`)
    if (local.ok) {
      const hex = (await local.text()).trim()
      if (/^[0-9a-fA-F]+$/.test(hex) && hex.length >= 20) {
        return hex
      }
    }
  } catch {
    // fall through to WhatsOnChain
  }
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

export type InternalizeLockOnlyResult = {
  txid: string
  lockOutputIndex: number
  lockAmount: number
  unlockHeight: number
}

/**
 * Retroactively basket-insert ONLY the lock output of a broadcast LockLikeMint
 * into `vzn locks` without touching change (`vzn mint funding`) or token
 * (`bsv21`) outputs that may already be tracked or spent.
 */
export async function internalizeLockOnlyByTxid(
  txidInput: string,
  options?: { likedTxid?: string }
): Promise<InternalizeLockOnlyResult> {
  const txid = normalizeTxid(txidInput)
  const funding = await getBrc100FundingIdentity()
  const fundingScriptHex = new P2PKH().lock(funding.address).toHex()

  const rawtx = await fetchRawTxHex(txid)
  const sdkTx = Transaction.fromHex(rawtx)
  if (sdkTx.id('hex') !== txid) {
    throw new Error('Fetched transaction id does not match the requested txid')
  }

  const { lockOutputIndex, lockAmount } = findMintOutputIndexesFromSdkTx(
    sdkTx,
    fundingScriptHex
  )

  const lockScriptHex = sdkTx.outputs[lockOutputIndex].lockingScript.toHex()
  const unlockHeight = extractUnlockHeightFromLockScript(
    lockScriptHex,
    funding.pkhHex
  )
  if (typeof unlockHeight !== 'number' || unlockHeight <= 0) {
    throw new Error(
      'Lock output does not match this wallet’s funding key (may belong to a different wallet)'
    )
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const likedTxid = (options?.likedTxid?.trim() || txid).slice(0, 64)
  const atomicBeef = await buildVerifiedAtomicBeef(rawtx, txid)

  await wallet.internalizeAction({
    description: 'Reconcile missing VZN lock',
    tx: atomicBeef,
    labels: ['vzn', 'locklikemint', 'reconcile', likedTxid],
    outputs: [
      {
        outputIndex: lockOutputIndex,
        protocol: 'basket insertion',
        insertionRemittance: {
          basket: BRC100_LOCKS_BASKET,
          customInstructions: lockCustomInstructions({
            lockAmount,
            unlockHeight,
            likedTxid,
          }),
          tags: ['lock', `height:${unlockHeight}`],
        },
      },
    ],
    seekPermission: true,
  })

  return {
    txid,
    lockOutputIndex,
    lockAmount,
    unlockHeight,
  }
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

export type ReconcileFundingInput = {
  txid: string
  vout: number
  satoshis?: number
}

export type InternalizeFundingResult = {
  internalizedOutpoints: string[]
  errors: string[]
}

/**
 * Internalize on-chain UTXOs paying the derived funding address into
 * `vzn mint funding` so they appear in `/basket` and can be swept to the
 * main BRC-100 wallet.
 */
export async function internalizeFundingOutputs(
  utxos: ReconcileFundingInput[],
  onProgress?: (completedTxs: number, totalTxs: number) => void
): Promise<InternalizeFundingResult> {
  const internalizedOutpoints: string[] = []
  const errors: string[] = []

  const byTxid = new Map<string, number[]>()
  for (const utxo of utxos) {
    const txid = utxo.txid.trim().toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(txid) || !Number.isInteger(utxo.vout) || utxo.vout < 0) {
      continue
    }
    const existing = byTxid.get(txid) ?? []
    if (!existing.includes(utxo.vout)) {
      existing.push(utxo.vout)
      byTxid.set(txid, existing)
    }
  }

  const entries = Array.from(byTxid.entries())
  if (entries.length === 0) {
    return { internalizedOutpoints, errors }
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  let completed = 0
  for (const [txid, vouts] of entries) {
    try {
      const rawtx = await fetchRawTxHex(txid)
      const atomicBeef = await buildVerifiedAtomicBeef(rawtx, txid)
      await wallet.internalizeAction({
        description: 'VZN funding reconcile',
        tx: atomicBeef,
        labels: ['vzn', 'reconcile'],
        outputs: vouts.map((outputIndex) => ({
          outputIndex,
          protocol: 'basket insertion' as const,
          insertionRemittance: {
            basket: BRC100_FUNDING_BASKET,
            customInstructions: fundingCustomInstructions(),
            tags: ['reconcile'],
          },
        })),
        seekPermission: true,
      })
      for (const vout of vouts) {
        internalizedOutpoints.push(`${txid}.${vout}`)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${txid.slice(0, 8)}…: ${message}`)
      console.warn('[brc100] reconcile internalize failed:', txid, error)
    }
    completed += 1
    onProgress?.(completed, entries.length)
  }

  return { internalizedOutpoints, errors }
}

/**
 * Remove stale/already-spent outputs from `vzn mint funding`.
 */
export async function relinquishStaleFundingOutputs(
  outpoints: string[]
): Promise<{ relinquished: string[]; errors: string[] }> {
  const relinquished: string[] = []
  const errors: string[] = []
  if (outpoints.length === 0) return { relinquished, errors }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  for (const rawOutpoint of outpoints) {
    const outpoint = toOutpointDot(rawOutpoint)
    try {
      await wallet.relinquishOutput({
        basket: BRC100_FUNDING_BASKET,
        output: outpoint,
      })
      relinquished.push(outpoint)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${outpoint.slice(0, 10)}…: ${message}`)
      console.warn('[brc100] relinquish stale funding failed:', outpoint, error)
    }
  }

  return { relinquished, errors }
}

export type AppBasketOutputEntry = {
  basket: string
  outpoint: string
  txid: string
  vout: number
  satoshis: number
  spendable: boolean
}

const APP_OWNED_BASKETS = [
  BRC100_FUNDING_BASKET,
  BRC100_LOCKS_BASKET,
  BRC100_TOKENS_BASKET,
] as const

function parseDotOrUnderscoreOutpoint(raw: string): { txid: string; vout: number } | null {
  const m = raw.trim().match(/^([0-9a-fA-F]{64})[._:](\d+)$/)
  if (!m) return null
  return { txid: m[1].toLowerCase(), vout: Number.parseInt(m[2], 10) }
}

/**
 * List all outputs across the app-owned BRC-100 baskets
 * (`vzn mint funding`, `vzn locks`, `bsv21`).
 */
export async function listAppBasketOutputs(): Promise<{
  outputs: AppBasketOutputEntry[]
  errors: string[]
}> {
  const outputs: AppBasketOutputEntry[] = []
  const errors: string[] = []

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  for (const basket of APP_OWNED_BASKETS) {
    try {
      const listed = await wallet.listOutputs({
        basket,
        limit: 1000,
      })
      for (const item of listed.outputs ?? []) {
        const parsed = parseDotOrUnderscoreOutpoint(item.outpoint)
        if (!parsed) continue
        outputs.push({
          basket,
          outpoint: `${parsed.txid}.${parsed.vout}`,
          txid: parsed.txid,
          vout: parsed.vout,
          satoshis: item.satoshis ?? 0,
          spendable: item.spendable !== false,
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${basket}: ${message}`)
      console.warn(`[brc100] listOutputs(${basket}) failed:`, error)
    }
  }

  return { outputs, errors }
}

/**
 * Scan all app-owned BRC-100 baskets against WhatsOnChain (`/api/woc/txs`)
 * and return outputs whose txid does not exist on-chain (unbroadcast ghosts).
 */
export async function findUnbroadcastBasketOutputs(): Promise<{
  ghosts: AppBasketOutputEntry[]
  checkedTxids: number
  totalOutputs: number
  errors: string[]
}> {
  const { outputs, errors } = await listAppBasketOutputs()
  const uniqueTxids = Array.from(new Set(outputs.map((o) => o.txid)))
  const confirmedOnChain = new Set<string>()
  const failedTxids = new Set<string>()

  const BATCH_SIZE = 20
  for (let i = 0; i < uniqueTxids.length; i += BATCH_SIZE) {
    const batch = uniqueTxids.slice(i, i + BATCH_SIZE)
    try {
      const res = await fetch('/api/woc/txs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txids: batch }),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText)
        errors.push(`WoC batch check failed (${res.status}): ${text.slice(0, 140)}`)
        for (const txid of batch) failedTxids.add(txid)
        continue
      }
      const rows = (await res.json()) as Array<{ txid?: string }>
      if (Array.isArray(rows)) {
        for (const row of rows) {
          if (typeof row?.txid === 'string' && row.txid.length === 64) {
            confirmedOnChain.add(row.txid.toLowerCase())
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`WoC batch check error: ${message}`)
      for (const txid of batch) failedTxids.add(txid)
    }
  }

  const ghosts = outputs.filter(
    (o) => !confirmedOnChain.has(o.txid) && !failedTxids.has(o.txid)
  )

  return {
    ghosts,
    checkedTxids: uniqueTxids.length - failedTxids.size,
    totalOutputs: outputs.length,
    errors,
  }
}

/**
 * Relinquish arbitrary outputs across app-owned BRC-100 baskets.
 */
export async function relinquishBasketOutputs(
  targets: Array<{ basket: string; outpoint: string }>
): Promise<{
  relinquished: Array<{ basket: string; outpoint: string }>
  errors: string[]
}> {
  const relinquished: Array<{ basket: string; outpoint: string }> = []
  const errors: string[] = []
  if (targets.length === 0) return { relinquished, errors }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  for (const target of targets) {
    const outpoint = toOutpointDot(target.outpoint)
    try {
      await wallet.relinquishOutput({
        basket: target.basket,
        output: outpoint,
      })
      relinquished.push({ basket: target.basket, outpoint })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${target.basket} ${outpoint.slice(0, 10)}…: ${message}`)
      console.warn('[brc100] relinquishBasketOutputs failed:', target.basket, outpoint, error)
    }
  }

  return { relinquished, errors }
}
