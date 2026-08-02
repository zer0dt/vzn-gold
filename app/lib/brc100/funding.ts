'use client'

import { Transaction } from '@bsv/sdk'
import { bsv } from 'scrypt-ts'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import { listBrc100BasketOutputs } from '@/app/lib/brc100/baskets'
import {
  BRC100_FUNDING_BASKET,
  BRC100_FUNDING_KEY_ID,
  BRC100_FUNDING_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'

/** Standard upper bound for a P2PKH unlock (DER sig + pubkey). */
const P2PKH_UNLOCKING_SCRIPT_LENGTH = 108

export type Brc100FundingIdentity = {
  publicKeyHex: string
  address: string
  pkhHex: string
}

const SIGHASH_TYPE =
  bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID

let cachedIdentity: Brc100FundingIdentity | null = null

/**
 * Address the app funds mints from. The private key stays in the BRC-100
 * wallet; only signatures cross the boundary.
 */
export async function getBrc100FundingIdentity(): Promise<Brc100FundingIdentity> {
  if (cachedIdentity) return cachedIdentity

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const { publicKey } = await wallet.getPublicKey({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    forSelf: true,
  })

  const pub = bsv.PublicKey.fromString(publicKey)
  const address = pub.toAddress(bsv.Networks.mainnet)

  cachedIdentity = {
    publicKeyHex: publicKey,
    address: address.toString(),
    pkhHex: address.hashBuffer.toString('hex'),
  }
  return cachedIdentity
}

export function clearBrc100FundingIdentity(): void {
  cachedIdentity = null
}

/**
 * Move satoshis from the wallet's own change pool to the app funding address.
 * The wallet may split its change however it likes — this is a plain payment,
 * not the mint. Creates `count` equal-sized P2PKH outputs for parallel mints.
 */
export async function topUpBrc100Funding(
  satoshisPerOutput: number,
  count = 1
): Promise<{
  txid: string
  address: string
}> {
  if (!Number.isInteger(satoshisPerOutput) || satoshisPerOutput <= 0) {
    throw new Error('Top-up amount must be a positive whole number of satoshis')
  }
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('Top-up count must be a positive integer')
  }

  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const identity = await getBrc100FundingIdentity()
  const lockingScript = bsv.Script.buildPublicKeyHashOut(
    bsv.Address.fromString(identity.address)
  ).toHex()

  const customInstructions = JSON.stringify({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    type: 'P2PKH',
  })

  const result = await wallet.createAction({
    description: 'Fund VZN mint balance',
    outputs: Array.from({ length: count }, (_, index) => ({
      lockingScript,
      satoshis: satoshisPerOutput,
      basket: BRC100_FUNDING_BASKET,
      customInstructions,
      outputDescription: `VZN mint funding ${index + 1}/${count}`,
    })),
  })

  if (!result.txid) {
    throw new Error('Wallet did not return a txid for the funding top-up')
  }

  return { txid: result.txid, address: identity.address }
}

function outpointKey(txid: string | undefined, vout: number | undefined): string | null {
  if (!txid || typeof vout !== 'number' || !Number.isInteger(vout) || vout < 0) return null
  return `${txid}.${vout}`
}

/**
 * Convert a signable AtomicBEEF into a bsv.Transaction with prevout data so
 * `signBrc100FundingInputs` can compute sighashes.
 */
function bsvTxFromAtomicBeef(atomicBeef: number[]): bsv.Transaction {
  const sdkTx = Transaction.fromAtomicBEEF(atomicBeef)
  const bsvTx = new bsv.Transaction(sdkTx.toHex())

  for (let i = 0; i < sdkTx.inputs.length; i += 1) {
    const input = sdkTx.inputs[i]
    const source = input.sourceTransaction
    const vout = input.sourceOutputIndex
    if (!source || typeof vout !== 'number') {
      throw new Error(`Signable sweep tx input ${i} is missing its source transaction`)
    }
    const prev = source.outputs[vout]
    if (!prev) {
      throw new Error(`Signable sweep tx input ${i} references a missing source output`)
    }
    bsvTx.inputs[i].output = new bsv.Transaction.Output({
      satoshis: Number(prev.satoshis ?? 0),
      script: bsv.Script.fromHex(prev.lockingScript.toHex()),
    })
  }

  return bsvTx
}

/**
 * Spend every tracked `vzn mint funding` UTXO and let the BRC-100 wallet
 * return the value (minus fee) to its default change basket.
 *
 * Basket outputs are type `custom` (not SABPPP change), so createAction returns
 * a signable draft; we unlock with the derived funding key via createSignature.
 */
export async function sweepBrc100FundingToDefault(): Promise<{
  txid: string
  satoshis: number
  outputCount: number
}> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const listing = await listBrc100BasketOutputs(BRC100_FUNDING_BASKET)
  const spendable = listing.outputs.filter(
    (output) => output.spendable !== false && (output.satoshis ?? 0) > 0
  )
  if (spendable.length === 0) {
    throw new Error('No mint funding outputs to sweep back to the wallet')
  }

  const satoshis = spendable.reduce((sum, output) => sum + (output.satoshis ?? 0), 0)
  const fundingOutpoints = new Set(spendable.map((output) => output.outpoint))

  // Prefer a single listOutputs round-trip that also returns aggregated BEEF.
  const withBeef = await wallet.listOutputs({
    basket: BRC100_FUNDING_BASKET,
    include: 'entire transactions',
    includeCustomInstructions: true,
    limit: Math.min(10000, Math.max(spendable.length, 10)),
    seekPermission: true,
  })

  const draft = await wallet.createAction({
    description: 'Return VZN mint funding to wallet',
    labels: ['vzn', 'sweep'],
    inputBEEF: withBeef.BEEF,
    inputs: spendable.map((output) => ({
      outpoint: output.outpoint,
      unlockingScriptLength: P2PKH_UNLOCKING_SCRIPT_LENGTH,
      inputDescription: 'VZN mint funding',
    })),
  })

  if (draft.txid && !draft.signableTransaction) {
    return { txid: draft.txid, satoshis, outputCount: spendable.length }
  }

  const signable = draft.signableTransaction
  if (!signable?.tx || !signable.reference) {
    throw new Error('Wallet did not return a signable sweep transaction')
  }

  const sdkTx = Transaction.fromAtomicBEEF(signable.tx)
  const bsvTx = bsvTxFromAtomicBeef(Array.from(signable.tx))
  const indexesToSign: number[] = []

  for (let i = 0; i < sdkTx.inputs.length; i += 1) {
    const key = outpointKey(sdkTx.inputs[i].sourceTXID, sdkTx.inputs[i].sourceOutputIndex)
    if (key && fundingOutpoints.has(key)) {
      indexesToSign.push(i)
    }
  }

  if (indexesToSign.length === 0) {
    throw new Error('Sweep draft did not include any funding basket inputs to sign')
  }

  await signBrc100FundingInputs(bsvTx, indexesToSign)

  const spends: Record<number, { unlockingScript: string }> = {}
  for (const index of indexesToSign) {
    const script = bsvTx.inputs[index]?.script
    if (!script) {
      throw new Error(`Missing unlocking script for sweep input ${index}`)
    }
    spends[index] = { unlockingScript: script.toHex() }
  }

  const signed = await wallet.signAction({
    reference: signable.reference,
    spends,
  })

  if (!signed.txid) {
    throw new Error('Wallet did not return a txid for the funding sweep')
  }

  return {
    txid: signed.txid,
    satoshis,
    outputCount: spendable.length,
  }
}

async function createBrc100FundingSignature(
  sighash: Buffer
): Promise<{ derBuffer: Buffer; pubKey: InstanceType<typeof bsv.PublicKey> }> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()

  const identity = await getBrc100FundingIdentity()
  const pubKey = bsv.PublicKey.fromString(identity.publicKeyHex)

  const { signature } = await wallet.createSignature({
    protocolID: BRC100_FUNDING_PROTOCOL_ID,
    keyID: BRC100_FUNDING_KEY_ID,
    counterparty: 'self',
    hashToDirectlySign: Array.from(sighash),
  })

  const derBuffer = Buffer.from(signature)
  const parsedSignature = bsv.crypto.Signature.fromDER(derBuffer)
  // Catch a derivation mismatch here rather than as an obscure broadcast rejection.
  if (!bsv.crypto.ECDSA.verify(sighash, parsedSignature, pubKey)) {
    throw new Error(
      'Wallet signature does not match the derived mint-funding key'
    )
  }

  return { derBuffer, pubKey }
}

/**
 * Sign P2PKH funding inputs with the wallet-held key.
 *
 * bsv's `Sighash.sign` reverses the sighash and signs little-endian; we build
 * the preimage ourselves and hand the wallet the plain double-SHA256 so
 * `hashToDirectlySign` produces an equivalent signature.
 */
export async function signBrc100FundingInputs(
  tx: bsv.Transaction,
  inputIndexes: number[]
): Promise<void> {
  if (inputIndexes.length === 0) return

  for (const inputIndex of inputIndexes) {
    const input = tx.inputs[inputIndex]
    if (!input?.output) {
      throw new Error(`Funding input ${inputIndex} is missing its previous output`)
    }

    const subscript = input.output.script
    const satoshisBN = bsv.crypto.BN.fromNumber(input.output.satoshis)
    const preimage = bsv.Transaction.Sighash.sighashPreimage(
      tx,
      SIGHASH_TYPE,
      inputIndex,
      subscript,
      satoshisBN
    )
    const sighash = bsv.crypto.Hash.sha256sha256(preimage)
    const { derBuffer, pubKey } = await createBrc100FundingSignature(sighash)

    input.setScript(
      new bsv.Script()
        .add(Buffer.concat([derBuffer, Buffer.from([SIGHASH_TYPE])]))
        .add(pubKey.toBuffer())
    )
  }
}

/**
 * Build a lockup unlocking script (sig + pubkey + preimage) using the same
 * mint-funding key that locked the CLTV output at mint time.
 */
export async function signBrc100LockUnlockScript(args: {
  txHex: string
  inputIndex: number
  lockScriptHex: string
  satoshis: number
}): Promise<string> {
  const tx = new bsv.Transaction(args.txHex)
  const scriptCode = bsv.Script.fromHex(args.lockScriptHex)
  const value = new bsv.crypto.BN(args.satoshis)
  const preimage = bsv.Transaction.Sighash.sighashPreimage(
    tx,
    SIGHASH_TYPE,
    args.inputIndex,
    scriptCode,
    value
  )
  const sighash = bsv.crypto.Hash.sha256sha256(preimage)
  const { derBuffer, pubKey } = await createBrc100FundingSignature(sighash)
  const sigWithType = Buffer.concat([derBuffer, Buffer.from([SIGHASH_TYPE])])

  return bsv.Script.fromASM(
    `${sigWithType.toString('hex')} ${pubKey.toHex()} ${preimage.toString('hex')}`
  ).toHex()
}
