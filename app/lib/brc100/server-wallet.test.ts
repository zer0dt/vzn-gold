import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { PrivateKey, Script, Transaction, type CreateActionArgs } from '@bsv/sdk'
import {
  createServerWalletInstance,
  getServerWallet,
  getServerWalletStatus,
  isServerWalletConfigured,
  parseServerPrivateKey,
  resetServerWalletForTests,
  resolveServerWalletConfig,
  sponsorOpReturnWithWallet,
} from './server-wallet'

test('parseServerPrivateKey accepts both hex and WIF keys', () => {
  const randomKey = PrivateKey.fromRandom()
  const fromHex = parseServerPrivateKey(randomKey.toHex())
  const fromWif = parseServerPrivateKey(randomKey.toWif())

  assert.equal(fromHex.toHex(), randomKey.toHex())
  assert.equal(fromWif.toHex(), randomKey.toHex())
})

test('resolveServerWalletConfig respects prod vs dev defaults and env overrides', () => {
  const key = PrivateKey.fromRandom()

  assert.equal(isServerWalletConfigured({}), false)
  assert.equal(
    isServerWalletConfigured({ SERVER_WALLET_PRIVATE_KEY: key.toHex() }),
    true
  )

  const devCfg = resolveServerWalletConfig(undefined, {
    NODE_ENV: 'development',
    SERVER_WALLET_PRIVATE_KEY: key.toHex(),
  })
  assert.equal(devCfg.desiredUtxos, 5)
  assert.equal(devCfg.minUtxoValue, 1000)
  assert.equal(devCfg.chain, 'main')

  const prodCfg = resolveServerWalletConfig(undefined, {
    NODE_ENV: 'production',
    SERVER_WALLET_PRIVATE_KEY: key.toWif(),
    SERVER_WALLET_DB_PATH: '/var/lib/vzn-gold/test.sqlite',
    SERVER_WALLET_DESIRED_UTXOS: '48',
    SERVER_WALLET_MIN_UTXO_VALUE: '2000',
  })
  assert.equal(prodCfg.desiredUtxos, 48)
  assert.equal(prodCfg.minUtxoValue, 2000)
  assert.equal(prodCfg.dbPath, '/var/lib/vzn-gold/test.sqlite')
  assert.equal(prodCfg.identityKey, key.toPublicKey().toString())
})

test('createServerWalletInstance initializes SQLite WAL mode and default basket desired UTXOs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vzn-server-wallet-test-'))
  const dbPath = path.join(tmpDir, 'nested', 'wallet.sqlite')
  const key = PrivateKey.fromRandom()

  const sw = await createServerWalletInstance({
    rootKeyHex: key.toHex(),
    dbPath,
    chain: 'main',
    desiredUtxos: 24,
    minUtxoValue: 1500,
    databaseName: 'vzn_unit_test',
  })

  try {
    assert.equal(fs.existsSync(dbPath), true)

    const journalRows = (await sw.activeStorage.knex.raw('PRAGMA journal_mode')) as Array<{
      journal_mode?: string
    }>
    assert.equal(journalRows[0]?.journal_mode?.toLowerCase(), 'wal')

    const baskets = await sw.activeStorage.findOutputBaskets({
      partial: { userId: sw.userId, name: 'default' },
    })
    assert.equal(baskets.length, 1)
    assert.equal(baskets[0].numberOfDesiredUTXOs, 24)
    assert.equal(baskets[0].minimumDesiredUTXOValue, 1500)

    const status = await getServerWalletStatus(sw)
    assert.equal(status.identityKey, key.toPublicKey().toString())
    assert.equal(status.balanceSats, 0)
    assert.equal(status.spendableUtxos, 0)
    assert.equal(status.desiredUtxos, 24)
  } finally {
    await sw.wallet.destroy()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('getServerWallet coalesces concurrent initialization onto one singleton', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vzn-server-wallet-singleton-'))
  const dbPath = path.join(tmpDir, 'singleton.sqlite')
  const key = PrivateKey.fromRandom()

  const prevKey = process.env.SERVER_WALLET_PRIVATE_KEY
  const prevDb = process.env.SERVER_WALLET_DB_PATH
  const prevDesired = process.env.SERVER_WALLET_DESIRED_UTXOS

  process.env.SERVER_WALLET_PRIVATE_KEY = key.toHex()
  process.env.SERVER_WALLET_DB_PATH = dbPath
  process.env.SERVER_WALLET_DESIRED_UTXOS = '12'

  try {
    await resetServerWalletForTests()
    const [a, b] = await Promise.all([getServerWallet(), getServerWallet()])
    assert.strictEqual(a, b)
    assert.equal(a.identityKey, key.toPublicKey().toString())
    assert.equal(a.desiredUtxos, 12)
  } finally {
    await resetServerWalletForTests()
    if (prevKey === undefined) delete process.env.SERVER_WALLET_PRIVATE_KEY
    else process.env.SERVER_WALLET_PRIVATE_KEY = prevKey
    if (prevDb === undefined) delete process.env.SERVER_WALLET_DB_PATH
    else process.env.SERVER_WALLET_DB_PATH = prevDb
    if (prevDesired === undefined) delete process.env.SERVER_WALLET_DESIRED_UTXOS
    else process.env.SERVER_WALLET_DESIRED_UTXOS = prevDesired
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('sponsorOpReturnWithWallet passes 0-sat OP_RETURN scripts and extracts raw tx hex from AtomicBEEF', async () => {
  const opReturn = Script.fromASM(
    `OP_FALSE OP_RETURN ${Buffer.from('hello vzn', 'utf8').toString('hex')}`
  )
  const expectedTx = new Transaction()
  expectedTx.addOutput({ lockingScript: opReturn, satoshis: 0 })
  const expectedTxid = expectedTx.id('hex')
  const expectedRawHex = expectedTx.toHex()
  const atomicBeef = expectedTx.toAtomicBEEF()

  let capturedArgs: CreateActionArgs | null = null
  const mockWallet = {
    async createAction(args: CreateActionArgs) {
      capturedArgs = args
      return {
        txid: expectedTxid,
        tx: atomicBeef,
      }
    },
  }

  const res = await sponsorOpReturnWithWallet(mockWallet, {
    opReturnScripts: [opReturn],
    description: 'VZN.gold BSocial post',
  })

  assert.ok(capturedArgs)
  const args = capturedArgs as CreateActionArgs
  assert.equal(args.description, 'VZN.gold BSocial post')
  assert.equal(args.outputs?.length, 1)
  assert.equal(args.outputs?.[0].satoshis, 0)
  assert.equal(args.outputs?.[0].lockingScript, opReturn.toHex())
  assert.equal(args.options?.randomizeOutputs, false)
  assert.equal(args.options?.acceptDelayedBroadcast, false)

  assert.equal(res.txid, expectedTxid)
  assert.equal(res.rawTxHex, expectedRawHex)
})
