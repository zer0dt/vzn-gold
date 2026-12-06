import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { PrivateKey, PublicKey, Script } from '@bsv/sdk'
import {
  createServerWalletInstance,
  getServerWalletStatus,
  sponsorOpReturnWithWallet,
} from '../app/lib/brc100/server-wallet'

const BRC29_PROTOCOL_ID: [2, string] = [2, '3241645161d8']

function loadEnvFiles(): void {
  const candidates =
    process.env.NODE_ENV === 'production'
      ? ['.env.production', '.env']
      : ['.env.local', '.env']

  for (const filename of candidates) {
    const filePath = path.resolve(process.cwd(), filename)
    if (!fs.existsSync(filePath)) continue
    const raw = fs.readFileSync(filePath, 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#')) continue
      const eq = trimmed.indexOf('=')
      if (eq <= 0) continue
      const key = trimmed.slice(0, eq).trim()
      if (process.env[key] !== undefined) continue
      let value = trimmed.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      process.env[key] = value
    }
  }
}

function usage(): void {
  console.log(`Usage: npx tsx scripts/server-wallet.ts <command>

Commands:
  keygen
      Generate a new random SERVER_WALLET_PRIVATE_KEY (hex) and identity key.

  status
      Print server wallet identityKey, SQLite dbPath, balanceSats, and UTXO pool stats.

  fund-address [senderIdentityKey]
      Derive a BRC-29 P2PKH funding address and print the follow-up internalize command.
      Defaults senderIdentityKey to the server wallet's own identity key.

  internalize <txid> <derivationPrefix> <derivationSuffix> [vout=0] [senderIdentityKey]
      Fetch BEEF for <txid> and internalize the funding output into the SQLite wallet.

  split
      Trigger a minimal OP_RETURN self-action so wallet-toolbox splits change toward
      SERVER_WALLET_DESIRED_UTXOS.
`)
}

async function cmdKeygen(): Promise<void> {
  const priv = PrivateKey.fromRandom()
  console.log('Generated new BRC-100 server wallet key (keep this secret, do NOT share across environments):')
  console.log(`SERVER_WALLET_PRIVATE_KEY=${priv.toHex()}`)
  console.log(`Identity Public Key: ${priv.toPublicKey().toString()}`)
}

async function cmdStatus(): Promise<void> {
  const sw = await createServerWalletInstance()
  try {
    const status = await getServerWalletStatus(sw)
    console.log(JSON.stringify(status, null, 2))
  } finally {
    await sw.wallet.destroy()
  }
}

async function cmdFundAddress(senderIdentityKeyArg?: string): Promise<void> {
  const sw = await createServerWalletInstance()
  try {
    const senderIdentityKey = senderIdentityKeyArg?.trim() || sw.identityKey
    const derivationPrefix = crypto.randomBytes(16).toString('base64')
    const derivationSuffix = crypto.randomBytes(16).toString('base64')
    const keyID = `${derivationPrefix} ${derivationSuffix}`

    const { publicKey } = await sw.wallet.getPublicKey({
      protocolID: BRC29_PROTOCOL_ID,
      keyID,
      counterparty: senderIdentityKey,
      forSelf: true,
    })

    const address = PublicKey.fromString(publicKey).toAddress(
      sw.chain === 'test' ? 'testnet' : 'mainnet'
    )

    console.log('Send funding sats to this BRC-29 address:')
    console.log(`  Address:           ${address}`)
    console.log(`  Network:           ${sw.chain}`)
    console.log(`  derivationPrefix:  ${derivationPrefix}`)
    console.log(`  derivationSuffix:  ${derivationSuffix}`)
    console.log(`  senderIdentityKey: ${senderIdentityKey}`)
    console.log('')
    console.log('After sending, internalize the tx into SQLite with:')
    console.log(
      `  npx tsx scripts/server-wallet.ts internalize <TXID> "${derivationPrefix}" "${derivationSuffix}" <VOUT> "${senderIdentityKey}"`
    )
  } finally {
    await sw.wallet.destroy()
  }
}

async function cmdInternalize(args: string[]): Promise<void> {
  const [txid, derivationPrefix, derivationSuffix, voutArg = '0', senderIdentityKeyArg] = args
  if (!txid || !derivationPrefix || !derivationSuffix) {
    throw new Error(
      'Usage: internalize <txid> <derivationPrefix> <derivationSuffix> [vout=0] [senderIdentityKey]'
    )
  }

  const outputIndex = Number.parseInt(voutArg, 10)
  if (!Number.isInteger(outputIndex) || outputIndex < 0) {
    throw new Error(`Invalid vout: ${voutArg}`)
  }

  const sw = await createServerWalletInstance()
  try {
    const senderIdentityKey = senderIdentityKeyArg?.trim() || sw.identityKey
    const beef = await sw.services.getBeefForTxid(txid)
    const atomicBeef = beef.toBinaryAtomic(txid)

    const result = await sw.wallet.internalizeAction({
      tx: atomicBeef,
      description: `Fund VZN server wallet (${txid.slice(0, 8)})`,
      outputs: [
        {
          outputIndex,
          protocol: 'wallet payment',
          paymentRemittance: {
            derivationPrefix,
            derivationSuffix,
            senderIdentityKey,
          },
        },
      ],
    })

    const status = await getServerWalletStatus(sw)
    console.log('Internalize result:', JSON.stringify(result, null, 2))
    console.log('Updated wallet status:', JSON.stringify(status, null, 2))
  } finally {
    await sw.wallet.destroy()
  }
}

async function cmdSplit(): Promise<void> {
  const sw = await createServerWalletInstance()
  try {
    const before = await getServerWalletStatus(sw)
    console.log('Before split:', JSON.stringify(before, null, 2))

    if (before.balanceSats < before.minUtxoValue) {
      throw new Error(
        `Wallet balance (${before.balanceSats} sats) is too low to split (minUtxoValue=${before.minUtxoValue})`
      )
    }

    const markerHex = Buffer.from(`vzn-pool-split:${Date.now()}`, 'utf8').toString('hex')
    const opReturn = Script.fromASM(`OP_FALSE OP_RETURN ${markerHex}`)

    const { txid } = await sponsorOpReturnWithWallet(sw.wallet, {
      opReturnScripts: [opReturn],
      description: 'VZN server wallet UTXO pool split',
    })

    const after = await getServerWalletStatus(sw)
    console.log(`Split tx broadcast: ${txid}`)
    console.log('After split:', JSON.stringify(after, null, 2))
  } finally {
    await sw.wallet.destroy()
  }
}

async function main(): Promise<void> {
  loadEnvFiles()
  const [command, ...rest] = process.argv.slice(2)

  switch (command) {
    case 'keygen':
      await cmdKeygen()
      break
    case 'status':
      await cmdStatus()
      break
    case 'fund-address':
      await cmdFundAddress(rest[0])
      break
    case 'internalize':
      await cmdInternalize(rest)
      break
    case 'split':
      await cmdSplit()
      break
    default:
      usage()
      process.exitCode = command ? 1 : 0
  }
}

main().catch((error) => {
  console.error('[server-wallet CLI] Error:', error)
  process.exit(1)
})
