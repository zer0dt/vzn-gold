'use client'

import { Beef, Transaction, type InternalizeOutput } from '@bsv/sdk'
import { bsv } from 'scrypt-ts'
import type { Bsv21UnspentUtxo } from '@/app/api/overlay/bsv21/unspent/route'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import { BRC100_TOKENS_BASKET } from '@/app/lib/brc100/constants'
import { getBrc100CreatorKeys } from '@/app/lib/brc100/creator-rewards'
import { relinquishBasketOutputs } from '@/app/lib/brc100/internalize'
import { resolveBapSigningKeyId } from '@/app/lib/brc100/onesat-context'
import { BRC162_TAG_HEX } from '@/app/lib/brc162'

const SIGHASH_TYPE =
  bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID

export type SendVznResult = {
  txid: string
  amount: number
  tokenChange: number
  recipientAddress: string
}

export type SyncVznBasketResult = {
  syncedCount: number
  failedCount: number
  errors: string[]
}

function tokenIdToWireHex(originId: string): string {
  const m = /^([0-9a-f]{64})[._](\d+)$/i.exec(originId.trim())
  if (!m) throw new Error(`Invalid token origin ID: ${originId}`)
  const txidLe = Buffer.from(m[1], 'hex').reverse().toString('hex')
  const voutBuf = Buffer.alloc(4)
  voutBuf.writeUInt32LE(Number(m[2]))
  return txidLe + voutBuf.toString('hex')
}

function encodeMinimalScriptIntHex(amount: bigint): string {
  if (amount <= BigInt(0)) {
    throw new Error('Token amount must be positive')
  }
  if (amount <= BigInt(16)) {
    return (0x50 + Number(amount)).toString(16).padStart(2, '0')
  }
  const bytes: number[] = []
  let n = amount
  while (n > BigInt(0)) {
    bytes.push(Number(n & BigInt(0xff)))
    n >>= BigInt(8)
  }
  if (bytes[bytes.length - 1] & 0x80) {
    bytes.push(0x00)
  }
  const lenHex = bytes.length.toString(16).padStart(2, '0')
  return lenHex + Buffer.from(bytes).toString('hex')
}

/**
 * Build a 1Color (BRC-162) P2PKH locking script:
 * `<"BSV21"> <36-byte wire tokenId> OP_2DROP <amount> OP_0 OP_2DROP <P2PKH>`
 */
export function build1ColorP2pkhScriptHex(
  originId: string,
  amount: bigint | number,
  address: string
): string {
  const amtBig = typeof amount === 'bigint' ? amount : BigInt(Math.floor(amount))
  const wireId = tokenIdToWireHex(originId)
  const p2pkhHex = bsv.Script.buildPublicKeyHashOut(
    bsv.Address.fromString(address.trim())
  ).toHex()
  return (
    BRC162_TAG_HEX +
    '24' +
    wireId +
    '6d' +
    encodeMinimalScriptIntHex(amtBig) +
    '006d' +
    p2pkhHex
  )
}

function hexToBytes(hex: string): number[] {
  const clean = hex.trim().replace(/^0x/i, '')
  if (!/^[0-9a-fA-F]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid AtomicBEEF hex')
  }
  const out: number[] = []
  for (let i = 0; i < clean.length; i += 2) {
    out.push(parseInt(clean.slice(i, i + 2), 16))
  }
  return out
}

function rewardCustomInstructions(originId: string, amt: number, sym: string): string {
  return JSON.stringify({
    p: 'bsv-20',
    op: 'transfer',
    id: originId,
    amt: String(amt),
    sym,
  })
}

function rewardTags(originId: string, amt: number, sym: string): string[] {
  return [
    'bsv21',
    `bsv21:${originId}`,
    `amt:${amt}`,
    'op:transfer',
    `sym:${sym.toLowerCase()}`,
  ]
}

function bsvTxFromSignableAtomicBeef(atomicBeef: number[] | Uint8Array): bsv.Transaction {
  const sdkTx = Transaction.fromAtomicBEEF(Array.from(atomicBeef))
  const bsvTx = new bsv.Transaction(sdkTx.toHex())
  for (let i = 0; i < sdkTx.inputs.length; i += 1) {
    const input = sdkTx.inputs[i]
    const source = input.sourceTransaction
    const vout = input.sourceOutputIndex
    if (!source || typeof vout !== 'number') continue
    const prev = source.outputs[vout]
    if (!prev) continue
    bsvTx.inputs[i].output = new bsv.Transaction.Output({
      satoshis: Number(prev.satoshis ?? 0),
      script: bsv.Script.fromHex(prev.lockingScript.toHex()),
    })
  }
  return bsvTx
}

/**
 * Send 1Color (BRC-162) $VZN tokens from the signed-in user's owner address
 * to another BAP profile's address, funding network fees from the default
 * BRC-100 wallet (leaving the LockLikeMint funding basket untouched).
 */
export async function sendVznTokens(params: {
  recipientAddress: string
  amount: number
  utxos: Bsv21UnspentUtxo[]
  ownerAddress: string
  originId: string
  sym?: string
  onStatus?: (status: string) => void
}): Promise<SendVznResult> {
  const {
    recipientAddress,
    amount,
    utxos,
    ownerAddress,
    originId,
    sym = 'VZN',
    onStatus,
  } = params

  const cleanRecipient = recipientAddress.trim()
  const cleanOwner = ownerAddress.trim()
  const cleanOrigin = originId.trim().toLowerCase()
  const sendAmount = Math.floor(amount)

  if (!cleanRecipient) throw new Error('Recipient is required')
  bsv.Address.fromString(cleanRecipient)
  if (!Number.isFinite(sendAmount) || sendAmount <= 0) {
    throw new Error('Amount must be a positive whole number')
  }

  // Select token UTXOs (exact match first, else smallest-first)
  const validTokenUtxos = utxos.filter((u) => u.amt > 0)
  const exactMatch = validTokenUtxos.find((u) => u.amt === sendAmount)
  const selectedTokens: Bsv21UnspentUtxo[] = []
  let tokenInputSum = 0

  if (exactMatch) {
    selectedTokens.push(exactMatch)
    tokenInputSum = exactMatch.amt
  } else {
    const sorted = [...validTokenUtxos].sort((a, b) => a.amt - b.amt)
    for (const u of sorted) {
      selectedTokens.push(u)
      tokenInputSum += u.amt
      if (tokenInputSum >= sendAmount) break
    }
  }

  if (tokenInputSum < sendAmount) {
    throw new Error(
      `Insufficient ${sym} balance (${tokenInputSum.toLocaleString()} available)`
    )
  }

  const tokenChange = tokenInputSum - sendAmount

  onStatus?.('Connecting to BRC-100 wallet…')
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const [keyMap, currentBapKeyId] = await Promise.all([
    getBrc100CreatorKeys(),
    resolveBapSigningKeyId(),
  ])
  let changeAddress = cleanOwner
  for (const info of keyMap.values()) {
    if (info.keyID === currentBapKeyId) {
      changeAddress = info.address
      break
    }
  }
  for (const tokenUtxo of selectedTokens) {
    const addr = (tokenUtxo.address || cleanOwner).trim()
    if (!keyMap.has(addr)) {
      throw new Error(
        `Connected wallet does not control token address ${addr.slice(0, 10)}…`
      )
    }
  }

  // Fetch and merge BEEF for each unique parent tx of our token inputs
  onStatus?.('Fetching token provenance (BEEF)…')
  const uniqueParentTxids = Array.from(new Set(selectedTokens.map((u) => u.txid)))
  const mergedBeef = new Beef()
  for (const parentTxid of uniqueParentTxids) {
    const beefRes = await fetch(
      `/api/beef-cache?txid=${encodeURIComponent(parentTxid)}`,
      { cache: 'no-store' }
    )
    const beefBody = (await beefRes.json().catch(() => ({}))) as {
      beef?: string
      error?: string
    }
    if (!beefRes.ok || !beefBody.beef) {
      throw new Error(
        beefBody.error || `Could not fetch BEEF for token parent ${parentTxid.slice(0, 8)}…`
      )
    }
    mergedBeef.mergeBeef(hexToBytes(beefBody.beef))
  }

  // Build outputs: recipient 1Color output + optional sender 1Color change
  const outputs: Array<{
    lockingScript: string
    satoshis: number
    outputDescription: string
    basket?: string
    customInstructions?: string
    tags?: string[]
  }> = [
    {
      lockingScript: build1ColorP2pkhScriptHex(cleanOrigin, sendAmount, cleanRecipient),
      satoshis: 1,
      outputDescription: `Send ${sendAmount.toLocaleString()} $${sym}`,
    },
  ]

  if (tokenChange > 0) {
    outputs.push({
      lockingScript: build1ColorP2pkhScriptHex(cleanOrigin, tokenChange, changeAddress),
      satoshis: 1,
      outputDescription: `${tokenChange.toLocaleString()} $${sym} change`,
      basket: BRC100_TOKENS_BASKET,
      customInstructions: rewardCustomInstructions(cleanOrigin, tokenChange, sym),
      tags: rewardTags(cleanOrigin, tokenChange, sym),
    })
  }

  // Ask the default BRC-100 wallet to fund network fees & add its own BSV change
  onStatus?.('Authorizing in BRC-100 wallet…')
  const created = await wallet.createAction({
    description: `Send ${sendAmount.toLocaleString()} $${sym}`,
    inputBEEF: mergedBeef.toBinary(),
    inputs: selectedTokens.map((u, idx) => ({
      outpoint: u.outpoint,
      inputDescription: `Spend ${u.amt.toLocaleString()} $${sym} (${idx + 1}/${selectedTokens.length})`,
      unlockingScriptLength: 108,
    })),
    outputs,
    labels: ['vzn', 'bsv21', 'transfer'],
    options: {
      noSend: true,
      randomizeOutputs: false,
      acceptDelayedBroadcast: false,
    },
  })

  const signable = created.signableTransaction
  if (!signable?.tx || !signable?.reference) {
    throw new Error('Wallet did not return a signable transaction')
  }

  let signedTxBytes: number[] | Uint8Array | undefined
  let signedTxid: string | undefined

  try {
    onStatus?.(
      `Signing ${selectedTokens.length} ${sym} input${selectedTokens.length === 1 ? '' : 's'}…`
    )
    const bsvTx = bsvTxFromSignableAtomicBeef(signable.tx)
    const spends: Record<number, { unlockingScript: string }> = {}

    for (let i = 0; i < selectedTokens.length; i += 1) {
      const tokenUtxo = selectedTokens[i]
      const tokenAddr = (tokenUtxo.address || cleanOwner).trim()
      const keyInfo = keyMap.get(tokenAddr)
      if (!keyInfo) {
        throw new Error(`Missing derived key for token address ${tokenAddr}`)
      }
      // Locate this token outpoint in the signable tx inputs (default wallet may reorder or append fee inputs)
      const inputIndex = bsvTx.inputs.findIndex(
        (inp) =>
          inp.prevTxId.toString('hex').toLowerCase() === tokenUtxo.txid &&
          inp.outputIndex === tokenUtxo.vout
      )
      if (inputIndex < 0) {
        throw new Error(`Token input ${tokenUtxo.outpoint} not found in signable transaction`)
      }

      const prevScriptHex = build1ColorP2pkhScriptHex(cleanOrigin, tokenUtxo.amt, tokenAddr)
      const prevScript = bsv.Script.fromHex(prevScriptHex)
      const preimage = bsv.Transaction.Sighash.sighashPreimage(
        bsvTx,
        SIGHASH_TYPE,
        inputIndex,
        prevScript,
        bsv.crypto.BN.fromNumber(1)
      )
      const sighash = bsv.crypto.Hash.sha256sha256(preimage)
      const pubKey = bsv.PublicKey.fromString(keyInfo.publicKeyHex)

      const { signature } = await wallet.createSignature({
        protocolID: keyInfo.protocolID,
        keyID: keyInfo.keyID,
        counterparty: 'self',
        hashToDirectlySign: Array.from(sighash),
      })

      const derBuffer = Buffer.from(signature)
      const parsedSig = bsv.crypto.Signature.fromDER(derBuffer)
      if (!bsv.crypto.ECDSA.verify(sighash, parsedSig, pubKey)) {
        throw new Error(`Wallet signature verification failed on token input ${i}`)
      }

      const unlockingScript = bsv.Script.empty()
        .add(Buffer.concat([derBuffer, Buffer.from([SIGHASH_TYPE])]))
        .add(pubKey.toBuffer())
        .toHex()

      spends[inputIndex] = { unlockingScript }
    }

    onStatus?.('Finalizing wallet signature…')
    const signed = await wallet.signAction({
      reference: signable.reference,
      spends,
      options: {
        noSend: true,
        acceptDelayedBroadcast: false,
      },
    })
    signedTxBytes = signed.tx
    signedTxid = signed.txid
  } catch (err) {
    // Cleanly release the default wallet's reserved fee UTXO on any error before broadcast
    try {
      await wallet.abortAction({ reference: signable.reference })
    } catch {
      // ignore abort failure
    }
    throw err
  }

  if (!signedTxBytes || signedTxBytes.length === 0) {
    throw new Error('Wallet did not return signed transaction bytes')
  }

  const finalSdkTx = Transaction.fromAtomicBEEF(Array.from(signedTxBytes))
  const rawtx = finalSdkTx.toHex()
  const overlayBsv21Parents = uniqueParentTxids.map((txid) => ({
    originId: cleanOrigin,
    txid,
  }))

  onStatus?.('Submitting to overlay & broadcasting…')
  const res = await fetch('/api/beef-cache', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rawtx,
      originId: cleanOrigin,
      overlayBsv21Parents,
      knownTxids: uniqueParentTxids,
      submitOverlay: true,
      topics: [`tm_${cleanOrigin}`],
    }),
  })
  const body = (await res.json().catch(() => ({}))) as {
    txid?: string
    error?: string
    overlay?: { error?: string; message?: string }
  }
  if (!res.ok || !(body.txid || signedTxid)) {
    throw new Error(
      body.overlay?.error ||
        body.overlay?.message ||
        body.error ||
        `Transfer broadcast failed (${res.status})`
    )
  }

  // Best-effort relinquish of spent $VZN outpoints from bsv21 basket
  try {
    await relinquishBasketOutputs(
      selectedTokens.map((u) => ({
        basket: BRC100_TOKENS_BASKET,
        outpoint: u.outpoint,
      }))
    )
  } catch (basketErr) {
    console.warn('[vzn-transfer] post-broadcast basket relinquish warning:', basketErr)
  }

  return {
    txid: body.txid || signedTxid || finalSdkTx.id('hex'),
    amount: sendAmount,
    tokenChange,
    recipientAddress: cleanRecipient,
  }
}

/**
 * Pull on-chain $VZN UTXOs (e.g. received from another BAP profile) into the
 * user's BRC-100 `bsv21` basket by fetching verified AtomicBEEF from `/api/beef-cache`.
 */
export async function syncVznUtxosToWalletBasket(params: {
  utxos: Bsv21UnspentUtxo[]
  originId: string
  sym?: string
  onStatus?: (status: string) => void
}): Promise<SyncVznBasketResult> {
  const { utxos, originId, sym = 'VZN', onStatus } = params
  const cleanOrigin = originId.trim().toLowerCase()
  if (utxos.length === 0) {
    return { syncedCount: 0, failedCount: 0, errors: [] }
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const byTxid = new Map<string, Bsv21UnspentUtxo[]>()
  for (const u of utxos) {
    const list = byTxid.get(u.txid) ?? []
    list.push(u)
    byTxid.set(u.txid, list)
  }

  let syncedCount = 0
  let failedCount = 0
  const errors: string[] = []
  let idx = 0

  for (const [txid, txUtxos] of byTxid.entries()) {
    idx += 1
    onStatus?.(`Syncing ${idx}/${byTxid.size}…`)
    try {
      const beefRes = await fetch(
        `/api/beef-cache?txid=${encodeURIComponent(txid)}`,
        { cache: 'no-store' }
      )
      const beefBody = (await beefRes.json().catch(() => ({}))) as {
        beef?: string
        error?: string
      }
      if (!beefRes.ok || !beefBody.beef) {
        throw new Error(beefBody.error || `Could not fetch BEEF for ${txid.slice(0, 8)}…`)
      }

      const outputs: InternalizeOutput[] = txUtxos.map((u) => ({
        outputIndex: u.vout,
        protocol: 'basket insertion',
        insertionRemittance: {
          basket: BRC100_TOKENS_BASKET,
          customInstructions: rewardCustomInstructions(cleanOrigin, u.amt, sym),
          tags: rewardTags(cleanOrigin, u.amt, sym),
        },
      }))

      await wallet.internalizeAction({
        tx: hexToBytes(beefBody.beef),
        outputs,
        description: `Receive $${sym} (${txUtxos.reduce((s, u) => s + u.amt, 0).toLocaleString()} ${sym})`,
        labels: ['vzn', 'bsv21', 'transfer'],
        seekPermission: true,
      })
      syncedCount += txUtxos.length
    } catch (err) {
      failedCount += txUtxos.length
      errors.push(err instanceof Error ? err.message : String(err))
    }
  }

  return { syncedCount, failedCount, errors }
}
