import assert from 'node:assert/strict'
import test from 'node:test'
import {
  bsv,
  MethodCallOptions,
  PubKeyHash,
  TestWallet,
  toByteString,
  Utils,
} from 'scrypt-ts'
import artifact from '../../artifacts/LockLikeMint1ColorParallel.json'
import { LockLikeMint1ColorParallel } from '../../src/contracts/LockLikeMint1ColorParallel'
import { buildDirectMintUnlockingScript } from './direct-mint-unlock'

LockLikeMint1ColorParallel.loadArtifact(artifact as never)

const TOKEN_ID = `${'11'.repeat(32)}_0`
const LOCK_PKH = 'aa'.repeat(20)
const REWARD_PKH = 'bb'.repeat(20)
const CREATOR_PKH = 'cc'.repeat(20)
const PLATFORM_PKH = 'dd'.repeat(20)
const FUNDING_KEY = bsv.PrivateKey.fromRandom(bsv.Networks.mainnet)
const FUNDING_ADDR = FUNDING_KEY.toAddress(bsv.Networks.mainnet)
const FUNDING_PKH = FUNDING_ADDR.hashBuffer.toString('hex')
const LIKED_TXID = 'ef'.repeat(32)
const APP_NAME = 'vzn.gold'

class DummyProvider {
  isConnected() {
    return true
  }
  async connect() {
    return this
  }
  getNetwork() {
    return bsv.Networks.mainnet
  }
  async getFeePerKb() {
    return 100
  }
}

async function assertParity(opts: {
  supply: bigint
  splitThreshold: bigint
  fundingSats: number
  expectChange: boolean
}) {
  const tokenIdWire = LockLikeMint1ColorParallel.tokenIdToWire(TOKEN_ID)
  const platformFeeOutput = Utils.buildPublicKeyHashOutput(
    PubKeyHash(toByteString(PLATFORM_PKH)),
    BigInt(500)
  )

  const initial = new LockLikeMint1ColorParallel(
    tokenIdWire,
    opts.supply,
    BigInt(1000), // sats
    BigInt(144), // blocks
    BigInt(100), // lim
    opts.splitThreshold,
    BigInt(890000), // lastHeight
    platformFeeOutput,
    BigInt(500) // creatorFeeSats
  )

  const minterScriptHex = LockLikeMint1ColorParallel.minterScriptHex(
    initial,
    opts.supply
  )
  const parentTx = new bsv.Transaction().addOutput(
    new bsv.Transaction.Output({
      script: bsv.Script.fromHex(minterScriptHex),
      satoshis: 1,
    })
  )

  const fromUTXO = {
    txId: parentTx.id,
    outputIndex: 0,
    satoshis: 1,
    script: minterScriptHex,
  }

  const contract = LockLikeMint1ColorParallel.fromMinterUtxo(fromUTXO)
  await contract.connect(
    new TestWallet(bsv.PrivateKey.fromRandom(), new DummyProvider() as never)
  )

  const lockPkh = PubKeyHash(toByteString(LOCK_PKH))
  const rewardPkh = PubKeyHash(toByteString(REWARD_PKH))
  const creatorPkh = PubKeyHash(toByteString(CREATOR_PKH))
  const lockAmount = BigInt(1000)
  const likedTxid = toByteString(LIKED_TXID, true)
  const appName = toByteString(APP_NAME, true)

  const { tx: builtTx } = await LockLikeMint1ColorParallel.buildTxForMint(
    contract,
    {
      lockTime: 890001,
      sequence: 0xfffffffe,
      changeAddress: FUNDING_ADDR.toString(),
    } as unknown as MethodCallOptions<LockLikeMint1ColorParallel>,
    lockPkh,
    rewardPkh,
    creatorPkh,
    lockAmount,
    likedTxid,
    appName
  )

  builtTx.from({
    txId: '22'.repeat(32),
    outputIndex: 0,
    script: bsv.Script.buildPublicKeyHashOut(FUNDING_ADDR).toHex(),
    satoshis: opts.fundingSats,
  })
  builtTx.feePerKb(100)
  builtTx.fee(opts.expectChange ? 500 : opts.fundingSats - 2000)
  builtTx.change(FUNDING_ADDR.toString())

  const changeAmount = BigInt(builtTx.getChangeAmount())
  if (opts.expectChange) {
    assert.ok(changeAmount > BigInt(0), 'expected positive change')
  } else {
    assert.equal(changeAmount, BigInt(0), 'expected zero change')
  }

  // 1. Reference sCrypt-ts unlocking script
  const scryptScript = await contract.getUnlockingScript(async (self: any) => {
    self.to = { tx: builtTx, inputIndex: 0 }
    self.from = { tx: parentTx, outputIndex: 0 }
    self.mint(lockPkh, rewardPkh, creatorPkh, lockAmount, likedTxid, appName)
  })

  // 2. Direct unlocking script
  const directScript = buildDirectMintUnlockingScript({
    tx: builtTx,
    inputIndex: 0,
    lockingScript: bsv.Script.fromHex(minterScriptHex),
    satoshis: 1,
    lockPkhHex: LOCK_PKH,
    rewardPkhHex: REWARD_PKH,
    creatorPkhHex: CREATOR_PKH,
    lockAmount,
    likedTxidHex: likedTxid,
    appNameHex: appName,
    changePkhHex: FUNDING_PKH,
    changeAmount,
  })

  assert.equal(
    directScript.toHex(),
    scryptScript.toHex(),
    'direct unlocking script must match scrypt-ts byte-for-byte'
  )

  // 3. Verify the direct unlocking script executes cleanly against the real locking script
  builtTx.inputs[0].setScript(directScript)
  const verifyResult = builtTx.verifyScript(0)
  assert.equal(verifyResult.success, true, `script verification failed: ${verifyResult.error}`)
}

test('direct mint unlock matches scrypt-ts byte-for-byte (splitting mint with change)', async () => {
  await assertParity({
    supply: BigInt(10000),
    splitThreshold: BigInt(200),
    fundingSats: 50000,
    expectChange: true,
  })
})

test('direct mint unlock matches scrypt-ts byte-for-byte (non-splitting mint, zero change)', async () => {
  await assertParity({
    supply: BigInt(150),
    splitThreshold: BigInt(200),
    fundingSats: 2500,
    expectChange: false,
  })
})

test('direct mint unlock matches scrypt-ts byte-for-byte (terminal mint exhausting supply)', async () => {
  await assertParity({
    supply: BigInt(100),
    splitThreshold: BigInt(200),
    fundingSats: 50000,
    expectChange: true,
  })
})
