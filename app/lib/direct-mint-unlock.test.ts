import assert from 'node:assert/strict'
import test from 'node:test'
import { LockingScript, P2PKH, PrivateKey, Spend, UnlockingScript } from '@bsv/sdk'
import {
  LockLikeMint1ColorParallelRunar,
  utf8ToHex,
} from '../../src/contracts/LockLikeMint1ColorParallelRunar'
import { buildDirectMintUnlockingScript } from './direct-mint-unlock'

function verifyDirectMintUnlock(opts: {
  supply: bigint
  splitThreshold: bigint
  includeChange: boolean
}) {
  const tokenId = `${'11'.repeat(32)}_0`
  const idWire = LockLikeMint1ColorParallelRunar.tokenIdToWire(tokenId)
  const feeAddr = PrivateKey.fromRandom().toAddress()
  const platformFeeOutput = LockLikeMint1ColorParallelRunar.buildOutput(
    new P2PKH().lock(feeAddr).toHex(),
    500n
  )

  const initial = new LockLikeMint1ColorParallelRunar(
    idWire,
    opts.supply,
    1000n,
    144n,
    100n,
    opts.splitThreshold,
    890000n,
    platformFeeOutput,
    500n
  )
  const fromUTXO = {
    txId: '22'.repeat(32),
    outputIndex: 0,
    satoshis: 1,
    script: initial.getMinterScriptHex(),
  }

  const minter = LockLikeMint1ColorParallelRunar.fromMinterUtxo(fromUTXO)
  const lockPkhHex = 'aa'.repeat(20)
  const rewardPkhHex = 'bb'.repeat(20)
  const creatorPkhHex = 'cc'.repeat(20)
  const changePkhHex = 'dd'.repeat(20)
  const likedTxidHex = utf8ToHex('ef'.repeat(32))
  const appNameHex = utf8ToHex('vzn.gold')
  const changeAmount = opts.includeChange ? 5000n : 0n

  const { tx } = LockLikeMint1ColorParallelRunar.buildTxForMint(
    minter,
    { lockTime: 890005, sequence: 0xfffffffe },
    lockPkhHex,
    rewardPkhHex,
    creatorPkhHex,
    1000n,
    likedTxidHex,
    appNameHex
  )

  tx.addInput({
    sourceTXID: '33'.repeat(32),
    sourceOutputIndex: 0,
    sequence: 0xffffffff,
    unlockingScript: new UnlockingScript(),
  })

  if (changeAmount > 0n) {
    tx.addOutput({
      lockingScript: LockingScript.fromHex(
        LockLikeMint1ColorParallelRunar.buildP2PKHScript(changePkhHex)
      ),
      satoshis: Number(changeAmount),
    })
  }

  const unlock = buildDirectMintUnlockingScript({
    tx,
    inputIndex: 0,
    lockingScriptHex: fromUTXO.script,
    satoshis: fromUTXO.satoshis,
    lockPkhHex,
    rewardPkhHex,
    creatorPkhHex,
    lockAmount: 1000n,
    likedTxidHex,
    appNameHex,
    changePkhHex,
    changeAmount,
  })
  tx.inputs[0].unlockingScript = unlock

  const spend = new Spend({
    sourceTXID: fromUTXO.txId,
    sourceOutputIndex: fromUTXO.outputIndex,
    sourceSatoshis: fromUTXO.satoshis,
    lockingScript: LockingScript.fromHex(fromUTXO.script),
    transactionVersion: tx.version,
    otherInputs: tx.inputs.slice(1),
    outputs: tx.outputs,
    inputIndex: 0,
    unlockingScript: unlock,
    inputSequence: tx.inputs[0].sequence ?? 0xfffffffe,
    lockTime: tx.lockTime,
  })
  assert.equal(spend.validate(), true, 'direct mint unlocking script must pass Spend.validate()')
}

test('direct mint unlock passes consensus Spend.validate() (splitting mint with change)', () => {
  verifyDirectMintUnlock({ supply: 10000n, splitThreshold: 200n, includeChange: true })
})

test('direct mint unlock passes consensus Spend.validate() (non-splitting mint, zero change)', () => {
  verifyDirectMintUnlock({ supply: 150n, splitThreshold: 200n, includeChange: false })
})

test('direct mint unlock passes consensus Spend.validate() (terminal mint exhausting supply)', () => {
  verifyDirectMintUnlock({ supply: 100n, splitThreshold: 200n, includeChange: true })
})
