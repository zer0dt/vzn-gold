import assert from 'node:assert/strict';
import test from 'node:test';
import {
  Hash,
  LockingScript,
  PrivateKey,
  Script,
  Spend,
  Transaction,
  TransactionSignature,
  UnlockingScript,
  Utils,
} from '@bsv/sdk';
import { decodeBrc162 } from '../../app/lib/brc162';
import { enrichLlm21MintFromTx, toLlm21MintSummary } from '../../app/lib/overlay/llm21-mint';
import {
  encodeMinimalPushData,
  encodeMinimalScriptNumber,
  encodeNum2BinLE,
  LOCK_SCRIPT_PREFIX,
  LOCK_SCRIPT_SUFFIX,
  LockLikeMint1ColorParallelRunar as RunarContract,
  MAX_LOCK_UNTIL_HEIGHT,
  SIGHASH_ANYONECANPAY_ALL,
  utf8ToHex,
} from './LockLikeMint1ColorParallelRunar';

const TOKEN_ID = `${'11'.repeat(32)}_0`;
const TOKEN_ID_WIRE = RunarContract.tokenIdToWire(TOKEN_ID);
const LOCK_KEY = PrivateKey.fromHex('0000000000000000000000000000000000000000000000000000000000000042');
const LOCK_PKH = Utils.toHex(Hash.hash160(LOCK_KEY.toPublicKey().encode(true) as number[]));
const REWARD_PKH = 'bb'.repeat(20);
const CREATOR_PKH = 'cc'.repeat(20);
const PLATFORM_PKH = 'dd'.repeat(20);
const CHANGE_PKH = 'ee'.repeat(20);
const LIKED_TXID = 'ef'.repeat(32);
const LIKED_TXID_HEX = utf8ToHex(LIKED_TXID);
const APP_NAME = 'vzn.gold';
const APP_NAME_HEX = utf8ToHex(APP_NAME);
const DEFAULT_PLATFORM_FEE_OUTPUT = RunarContract.buildP2PKHOutput(PLATFORM_PKH, 500n);

/**
 * Full BSV consensus validation via `@bsv/sdk`'s `Spend.validate()`
 * (real BIP-143 sighash, real secp256k1 OP_CHECKSIG, CLEANSTACK, MINIMALDATA, SIGPUSHONLY, LOW_S).
 */
function validateInputSpend(
  tx: Transaction,
  inputIndex: number,
  sourceLockingScriptHex: string,
  sourceSatoshis: number,
): { valid: boolean; error?: string } {
  const input = tx.inputs[inputIndex];
  if (!input) return { valid: false, error: `missing input ${inputIndex}` };
  const otherInputs = tx.inputs
    .filter((_, i) => i !== inputIndex)
    .map((inp, idx) => ({
      inputIndex: idx >= inputIndex ? idx + 1 : idx,
      sourceOutputIndex: inp.sourceOutputIndex,
      sourceTXID: inp.sourceTXID!,
      sequence: inp.sequence ?? 0xffffffff,
      unlockingScript: new UnlockingScript(),
      sourceSatoshis: 0,
      lockingScript: new LockingScript(),
    }));

  try {
    const spend = new Spend({
      sourceTXID: input.sourceTXID!,
      sourceOutputIndex: input.sourceOutputIndex,
      sourceSatoshis,
      lockingScript: LockingScript.fromHex(sourceLockingScriptHex),
      transactionVersion: tx.version,
      otherInputs: otherInputs as unknown as ConstructorParameters<typeof Spend>[0]['otherInputs'],
      outputs: tx.outputs,
      inputIndex,
      unlockingScript: UnlockingScript.fromHex(input.unlockingScript!.toHex()),
      inputSequence: input.sequence ?? 0xffffffff,
      lockTime: tx.lockTime,
    });
    return { valid: Boolean(spend.validate()) };
  } catch (err) {
    return { valid: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function makeMinter(overrides?: {
  supply?: bigint;
  sats?: bigint;
  blocks?: bigint;
  lim?: bigint;
  splitThreshold?: bigint;
  lastHeight?: bigint;
  platformFeeOutput?: string;
  creatorFeeSats?: bigint;
  txId?: string;
  outputIndex?: number;
}) {
  const supply = overrides?.supply ?? 10000n;
  const instance = new RunarContract(
    TOKEN_ID_WIRE,
    supply,
    overrides?.sats ?? 1000n,
    overrides?.blocks ?? 144n,
    overrides?.lim ?? 100n,
    overrides?.splitThreshold ?? 200n,
    overrides?.lastHeight ?? 890000n,
    overrides?.platformFeeOutput ?? DEFAULT_PLATFORM_FEE_OUTPUT,
    overrides?.creatorFeeSats ?? 500n,
  );
  const scriptHex = instance.getMinterScriptHex();
  const utxo = {
    txId: overrides?.txId ?? '22'.repeat(32),
    outputIndex: overrides?.outputIndex ?? 0,
    satoshis: 1,
    script: scriptHex,
  };
  return RunarContract.fromMinterUtxo(utxo);
}

function buildValidMintTx(
  minter: RunarContract,
  opts?: {
    lockTime?: number;
    sequence?: number;
    lockAmount?: bigint;
    lockPkhHex?: string;
    rewardPkhHex?: string;
    creatorPkhHex?: string;
    likedTxidHex?: string;
    appNameHex?: string;
    changeAmount?: bigint;
    changePkhHex?: string;
  },
) {
  const lockTime = opts?.lockTime ?? Number(minter.lastHeight) + 1;
  const sequence = opts?.sequence ?? 0xfffffffe;
  const lockAmount = opts?.lockAmount ?? minter.sats;
  const lockPkhHex = opts?.lockPkhHex ?? LOCK_PKH;
  const rewardPkhHex = opts?.rewardPkhHex ?? REWARD_PKH;
  const creatorPkhHex = opts?.creatorPkhHex ?? CREATOR_PKH;
  const likedTxidHex = opts?.likedTxidHex ?? LIKED_TXID_HEX;
  const appNameHex = opts?.appNameHex ?? APP_NAME_HEX;
  const changeAmount = opts?.changeAmount ?? 47500n;
  const changePkhHex = opts?.changePkhHex ?? CHANGE_PKH;

  const built = RunarContract.buildTxForMint(
    minter,
    { lockTime, sequence },
    lockPkhHex,
    rewardPkhHex,
    creatorPkhHex,
    lockAmount,
    likedTxidHex,
    appNameHex,
  );

  // Add a simulated BSV funding input (input 1) — ANYONECANPAY_ALL allows arbitrary funding inputs.
  built.tx.addInput({
    sourceTXID: '33'.repeat(32),
    sourceOutputIndex: 0,
    sequence: 0xffffffff,
    unlockingScript: new UnlockingScript(),
  });

  if (changeAmount > 0n) {
    built.tx.addOutput({
      lockingScript: LockingScript.fromHex(RunarContract.buildP2PKHScript(changePkhHex)),
      satoshis: Number(changeAmount),
    });
  }

  const unlock = RunarContract.buildDirectMintUnlockingScript({
    tx: built.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    satoshis: 1,
    lockPkhHex,
    rewardPkhHex,
    creatorPkhHex,
    lockAmount,
    likedTxidHex,
    appNameHex,
    changePkhHex,
    changeAmount,
  });
  built.tx.inputs[0].unlockingScript = unlock;

  return {
    ...built,
    lockTime,
    sequence,
    lockAmount,
    lockPkhHex,
    rewardPkhHex,
    creatorPkhHex,
    likedTxidHex,
    appNameHex,
    changeAmount,
    changePkhHex,
  };
}

function buildValidRefreshTx(
  minter: RunarContract,
  opts?: {
    lockTime?: number;
    sequence?: number;
    changeAmount?: bigint;
    changePkhHex?: string;
  },
) {
  const lockTime = opts?.lockTime ?? Number(minter.lastHeight) + 10;
  const sequence = opts?.sequence ?? 0xfffffffe;
  const changeAmount = opts?.changeAmount ?? 9500n;
  const changePkhHex = opts?.changePkhHex ?? CHANGE_PKH;

  const built = RunarContract.buildTxForRefresh(minter, { lockTime, sequence });
  built.tx.addInput({
    sourceTXID: '44'.repeat(32),
    sourceOutputIndex: 0,
    sequence: 0xffffffff,
    unlockingScript: new UnlockingScript(),
  });
  if (changeAmount > 0n) {
    built.tx.addOutput({
      lockingScript: LockingScript.fromHex(RunarContract.buildP2PKHScript(changePkhHex)),
      satoshis: Number(changeAmount),
    });
  }

  const unlock = RunarContract.buildDirectRefreshUnlockingScript({
    tx: built.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    satoshis: 1,
    changePkhHex,
    changeAmount,
  });
  built.tx.inputs[0].unlockingScript = unlock;

  return { ...built, lockTime, sequence, changeAmount, changePkhHex };
}

// ---------------------------------------------------------------------------
// 1. Byte-for-byte parity with sCrypt LockLikeMint1ColorParallel
// ---------------------------------------------------------------------------

test('byte-level encoding: tokenIdToWire, pushAmount, tokenPrefix across all byte widths', () => {
  assert.equal(SIGHASH_ANYONECANPAY_ALL, 0xc1);
  assert.equal(RunarContract.tokenIdToWire(TOKEN_ID), `${'11'.repeat(32)}00000000`);

  const vectors: Array<[bigint, string]> = [
    [1n, '51'],
    [2n, '52'],
    [15n, '5f'],
    [16n, '60'],
    [17n, '0111'],
    [127n, '017f'],
    [128n, '028000'],
    [255n, '02ff00'],
    [256n, '020001'],
    [32767n, '02ff7f'],
    [32768n, '03008000'],
    [8388607n, '03ffff7f'],
    [8388608n, '0400008000'],
    [2147483647n, '04ffffff7f'],
    [2147483648n, '050000008000'],
    [549755813887n, '05ffffffff7f'],
    [549755813888n, '06000000008000'],
    [140737488355327n, '06ffffffffff7f'],
    [140737488355328n, '0700000000008000'],
    [2100000000000000n, '070040075af07507'],
    [36028797018963967n, '07ffffffffffff7f'],
    [36028797018963968n, '080000000000008000'],
    [9223372036854775807n, '08ffffffffffffff7f'],
  ];

  for (const [amt, expectedPush] of vectors) {
    assert.equal(RunarContract.pushAmount(amt), expectedPush, `pushAmount mismatch for ${amt}`);
    const prefix = RunarContract.tokenPrefix(TOKEN_ID_WIRE, amt);
    assert.equal(prefix, `05425356323124${TOKEN_ID_WIRE}6d${expectedPush}006d`);
    const decoded = decodeBrc162(`${prefix}76a914${REWARD_PKH}88ac`);
    assert.ok(decoded, `decodeBrc162 failed for ${amt}`);
    assert.equal(decoded.amt, amt.toString());
  }
});

test('byte-level output format: lockup, BSocial MAP like, 1Color reward, and P2PKH fee outputs', () => {
  const runarLockOut = RunarContract.buildLockupOutput(LOCK_PKH, 1000n, 890145n);
  const expectedLockScript = `${LOCK_SCRIPT_PREFIX}${LOCK_PKH}03${encodeNum2BinLE(890145n, 3)}${LOCK_SCRIPT_SUFFIX}`;
  assert.equal(runarLockOut, RunarContract.buildOutput(expectedLockScript, 1000n));

  const runarLikeOut = RunarContract.buildBsocialLikeOutput(APP_NAME_HEX, LIKED_TXID_HEX);
  assert.ok(runarLikeOut.startsWith('0000000000000000'));
  assert.ok(runarLikeOut.includes(APP_NAME_HEX));
  assert.ok(runarLikeOut.includes(LIKED_TXID_HEX));

  const runarRewardOut = RunarContract.buildRewardOutput(REWARD_PKH, TOKEN_ID_WIRE, 100n);
  const expectedRewardScript = `${RunarContract.tokenPrefix(TOKEN_ID_WIRE, 100n)}76a914${REWARD_PKH}88ac`;
  assert.equal(runarRewardOut, RunarContract.buildOutput(expectedRewardScript, 1n));

  const runarFeeOut = RunarContract.buildP2PKHOutput(CREATOR_PKH, 500n);
  assert.equal(runarFeeOut, `f4010000000000001976a914${CREATOR_PKH}88ac`);
});

test('fromMinterUtxo round-trip recovers all 9 contract properties and decodes cleanly with BRC-162', () => {
  const customCases = [
    { supply: 1n, sats: 1n, blocks: 1n, lim: 1n, splitThreshold: 2n, lastHeight: 100n, creatorFeeSats: 1n },
    { supply: 16n, sats: 16n, blocks: 16n, lim: 16n, splitThreshold: 16n, lastHeight: 890000n, creatorFeeSats: 16n },
    { supply: 2100000000000000n, sats: 10000000n, blocks: 700n, lim: 1000n, splitThreshold: 2000n, lastHeight: 900000n, creatorFeeSats: 2500n },
  ];

  for (const c of customCases) {
    const deployed = new RunarContract(
      TOKEN_ID_WIRE,
      c.supply,
      c.sats,
      c.blocks,
      c.lim,
      c.splitThreshold,
      c.lastHeight,
      DEFAULT_PLATFORM_FEE_OUTPUT,
      c.creatorFeeSats,
    );
    const scriptHex = deployed.getMinterScriptHex();
    assert.equal(RunarContract.matchesScript(scriptHex), true);

    // BRC-162 decoder must recognize the 1Color prefix on the Rúnar minter UTXO
    const decoded1Color = decodeBrc162(scriptHex);
    assert.ok(decoded1Color, 'decodeBrc162 must parse Rúnar minter output');
    assert.equal(decoded1Color.tokenId, TOKEN_ID);
    assert.equal(decoded1Color.amt, c.supply.toString());
    assert.ok(decoded1Color.restHex.startsWith('61ab'), 'bare script must start with OP_NOP OP_CODESEPARATOR');

    // fromMinterUtxo must recover all 9 properties exactly
    const restored = RunarContract.fromMinterUtxo({
      txId: 'aa'.repeat(32),
      outputIndex: 0,
      satoshis: 1,
      script: scriptHex,
    });
    assert.equal(restored.id, TOKEN_ID_WIRE);
    assert.equal(restored.supply, c.supply);
    assert.equal(restored.sats, c.sats);
    assert.equal(restored.blocks, c.blocks);
    assert.equal(restored.lim, c.lim);
    assert.equal(restored.splitThreshold, c.splitThreshold);
    assert.equal(restored.lastHeight, c.lastHeight);
    assert.equal(restored.platformFeeOutput, DEFAULT_PLATFORM_FEE_OUTPUT);
    assert.equal(restored.creatorFeeSats, c.creatorFeeSats);
    assert.equal(restored.getMinterScriptHex(), scriptHex);
  }

  // Must NOT misidentify a non-Rúnar 1Color P2PKH or arbitrary script as a Rúnar minter
  const nonRunarScriptHex = `${RunarContract.tokenPrefix(TOKEN_ID_WIRE, 10000n)}76a914${REWARD_PKH}88ac`;
  assert.equal(RunarContract.matchesScript(nonRunarScriptHex), false);
});

// ---------------------------------------------------------------------------
// 2. Full BSV consensus validation — POSITIVE cases
// ---------------------------------------------------------------------------

test('consensus Spend.validate(): splitting mint with change + overlay decoder compatibility', () => {
  const minter = makeMinter({ supply: 10000n, splitThreshold: 200n });
  const built = buildValidMintTx(minter, { changeAmount: 47500n });

  // 2 successors + lockup + like + reward + platformFee + creatorFee + change = 8 outputs
  assert.equal(built.tx.outputs.length, 8);
  assert.deepEqual(built.successorSupplies, [4950n, 4950n]);

  const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
  assert.equal(res.valid, true, `splitting mint with change failed: ${res.error}`);

  // Verify VZN.gold's overlay decoder parses the Rúnar mint tx identically to sCrypt
  const enriched = enrichLlm21MintFromTx(built.tx);
  const summary = toLlm21MintSummary(enriched);
  assert.ok(summary, 'overlay llm21-mint decoder must parse Rúnar mint tx');
  assert.equal(summary.postTxid, LIKED_TXID);
  assert.equal(summary.appName, APP_NAME);
  assert.equal(summary.lockSatoshis, 1000);
  assert.equal(summary.lockOutputIndex, 2);
  assert.equal(summary.unlockHeight, 890001 + 144);
  assert.equal(summary.lockPkh, LOCK_PKH);
  assert.equal(summary.rewardPkh, REWARD_PKH);
});

test('consensus Spend.validate(): splitting mint with ZERO change (exact cover)', () => {
  const minter = makeMinter({ supply: 10001n, splitThreshold: 200n });
  const built = buildValidMintTx(minter, { changeAmount: 0n });

  assert.equal(built.tx.outputs.length, 7);
  // remainingSupply = 9901 -> ceil(9901/2) = 4951, floor = 4950
  assert.deepEqual(built.successorSupplies, [4951n, 4950n]);

  const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
  assert.equal(res.valid, true, `splitting mint zero-change failed: ${res.error}`);
});

test('consensus Spend.validate(): non-splitting mint with change and with zero change', () => {
  for (const changeAmount of [12345n, 0n]) {
    const minter = makeMinter({ supply: 150n, splitThreshold: 200n });
    const built = buildValidMintTx(minter, { changeAmount });

    assert.deepEqual(built.successorSupplies, [50n]);
    assert.equal(built.tx.outputs.length, changeAmount > 0n ? 7 : 6);

    const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
    assert.equal(res.valid, true, `non-splitting mint (change=${changeAmount}) failed: ${res.error}`);
  }
});

test('consensus Spend.validate(): terminal mint exhausting supply (exact lim and supply < lim)', () => {
  for (const supply of [100n, 42n, 1n]) {
    for (const changeAmount of [5000n, 0n]) {
      const minter = makeMinter({ supply, lim: 100n, splitThreshold: 200n });
      const built = buildValidMintTx(minter, { changeAmount });

      assert.deepEqual(built.successorSupplies, []);
      assert.equal(built.tx.outputs.length, changeAmount > 0n ? 6 : 5);

      const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
      assert.equal(
        res.valid,
        true,
        `terminal mint (supply=${supply}, change=${changeAmount}) failed: ${res.error}`,
      );
    }
  }
});

test('consensus Spend.validate(): on-chain pushAmount matches across every Bitcoin Script integer width boundary', () => {
  const testSupplies = [
    17n,
    128n,
    32768n,
    8388608n,
    2147483648n,
    549755813888n,
    140737488355328n,
    2100000000000000n,
    36028797018963968n,
    9223372036854775807n, // 2^63 - 1 max Rúnar state word
  ];

  for (const supply of testSupplies) {
    const minter = makeMinter({ supply, lim: 16n, splitThreshold: 20n });
    const built = buildValidMintTx(minter, { changeAmount: 1000n });
    const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
    assert.equal(res.valid, true, `mint failed at supply boundary ${supply}: ${res.error}`);

    // Verify both successor outputs decode with exact 1Color amounts
    for (let i = 0; i < built.successorSupplies.length; i++) {
      const dec = decodeBrc162(built.tx.outputs[i].lockingScript.toHex());
      assert.ok(dec, `successor ${i} at supply=${supply} failed BRC-162 decode`);
      assert.equal(dec.amt, built.successorSupplies[i].toString());
    }
  }
});

test('consensus Spend.validate(): mint boundary conditions (same-block locktime, lockAmount > sats, max lockUntil, >252B platformFeeOutput)', () => {
  // Same-block mint (lockTime === lastHeight) + extra lockAmount
  const m1 = makeMinter({ supply: 500n, sats: 1000n, lastHeight: 890000n });
  const b1 = buildValidMintTx(m1, { lockTime: 890000, lockAmount: 25000n });
  assert.equal(validateInputSpend(b1.tx, 0, m1.from!.script, 1).valid, true);

  // Exact MAX_LOCK_UNTIL_HEIGHT (8388607)
  const m2 = makeMinter({ supply: 500n, blocks: 144n, lastHeight: Number(MAX_LOCK_UNTIL_HEIGHT) - 144 > 0 ? MAX_LOCK_UNTIL_HEIGHT - 144n : 0n });
  const b2 = buildValidMintTx(m2, { lockTime: Number(MAX_LOCK_UNTIL_HEIGHT) - 144 });
  assert.equal(validateInputSpend(b2.tx, 0, m2.from!.script, 1).valid, true);

  // Non-P2PKH platformFeeOutput with >252-byte script (tests 3-byte 0xfd CompactSize path)
  const bigScriptHex = `006a4d2c01${'ab'.repeat(300)}`;
  const bigPlatformOut = RunarContract.buildOutput(bigScriptHex, 777n);
  const m3 = makeMinter({ supply: 500n, platformFeeOutput: bigPlatformOut });
  const b3 = buildValidMintTx(m3);
  assert.equal(validateInputSpend(b3.tx, 0, m3.from!.script, 1).valid, true);
});

test('consensus Spend.validate(): permissionless refresh() with change and with zero change', () => {
  for (const changeAmount of [8000n, 0n]) {
    const minter = makeMinter({ supply: 5000n, lastHeight: 890000n });
    const built = buildValidRefreshTx(minter, { lockTime: 890050, changeAmount });

    assert.equal(built.tx.outputs.length, changeAmount > 0n ? 2 : 1);
    const res = validateInputSpend(built.tx, 0, minter.from!.script, 1);
    assert.equal(res.valid, true, `refresh (change=${changeAmount}) failed: ${res.error}`);

    // Verify refreshed UTXO restores cleanly with same supply and new lastHeight
    const refreshed = RunarContract.fromMinterUtxo({
      txId: built.tx.id('hex'),
      outputIndex: 0,
      satoshis: 1,
      script: built.tx.outputs[0].lockingScript.toHex(),
    });
    assert.equal(refreshed.supply, 5000n);
    assert.equal(refreshed.lastHeight, 890050n);
  }
});

test('consensus Spend.validate(): full multi-hop lifecycle (split -> mint -> refresh -> mint -> terminal) + unlock lockup output', () => {
  // Hop 0: Genesis minter (supply=500, lim=100, splitThreshold=200, lastHeight=890000)
  const genesis = makeMinter({
    supply: 500n,
    sats: 1000n,
    blocks: 144n,
    lim: 100n,
    splitThreshold: 200n,
    lastHeight: 890000n,
  });

  // Hop 1: Split mint at height 890005 -> Branch A (200) + Branch B (200) + reward (100) + lockup until 890149
  const hop1 = buildValidMintTx(genesis, { lockTime: 890005, changeAmount: 10000n });
  assert.equal(validateInputSpend(hop1.tx, 0, genesis.from!.script, 1).valid, true);
  assert.deepEqual(hop1.successorSupplies, [200n, 200n]);

  const hop1Txid = hop1.tx.id('hex');
  const branchA = RunarContract.fromMinterUtxo({
    txId: hop1Txid,
    outputIndex: 0,
    satoshis: 1,
    script: hop1.tx.outputs[0].lockingScript.toHex(),
  });
  const branchB = RunarContract.fromMinterUtxo({
    txId: hop1Txid,
    outputIndex: 1,
    satoshis: 1,
    script: hop1.tx.outputs[1].lockingScript.toHex(),
  });
  assert.equal(branchA.supply, 200n);
  assert.equal(branchA.lastHeight, 890005n);
  assert.equal(branchB.supply, 200n);
  assert.equal(branchB.lastHeight, 890005n);

  // Hop 2: Spend Branch A at SAME block 890005 -> remaining=100 (< 200, non-splitting)
  const hop2 = buildValidMintTx(branchA, { lockTime: 890005, changeAmount: 0n });
  assert.equal(validateInputSpend(hop2.tx, 0, branchA.from!.script, 1).valid, true);
  const branchA2 = RunarContract.fromMinterUtxo({
    txId: hop2.tx.id('hex'),
    outputIndex: 0,
    satoshis: 1,
    script: hop2.tx.outputs[0].lockingScript.toHex(),
  });
  assert.equal(branchA2.supply, 100n);

  // Hop 3: Refresh idle Branch B from height 890005 -> 890100
  const hop3 = buildValidRefreshTx(branchB, { lockTime: 890100, changeAmount: 5000n });
  assert.equal(validateInputSpend(hop3.tx, 0, branchB.from!.script, 1).valid, true);
  const branchBRefreshed = RunarContract.fromMinterUtxo({
    txId: hop3.tx.id('hex'),
    outputIndex: 0,
    satoshis: 1,
    script: hop3.tx.outputs[0].lockingScript.toHex(),
  });
  assert.equal(branchBRefreshed.supply, 200n);
  assert.equal(branchBRefreshed.lastHeight, 890100n);

  // Hop 4: Spend refreshed Branch B at height 890100 -> remaining=100
  const hop4 = buildValidMintTx(branchBRefreshed, { lockTime: 890100, changeAmount: 2000n });
  assert.equal(validateInputSpend(hop4.tx, 0, branchBRefreshed.from!.script, 1).valid, true);

  // Hop 5: Terminal mint on Branch A2 (supply=100 -> 0 successors)
  const hop5 = buildValidMintTx(branchA2, { lockTime: 890200, changeAmount: 3000n });
  assert.equal(validateInputSpend(hop5.tx, 0, branchA2.from!.script, 1).valid, true);
  assert.deepEqual(hop5.successorSupplies, []);

  // Verify the lockup output from Hop 1 (vout 2, locked until 890149) is truly unlockable after maturity!
  const lockOutput = hop1.tx.outputs[2];
  const lockScriptHex = lockOutput.lockingScript.toHex();
  const buildLockUnlock = (unlockHeight: number, sequence = 0xfffffffe) => {
    const unlockTx = new Transaction();
    unlockTx.lockTime = unlockHeight;
    unlockTx.addInput({
      sourceTXID: hop1Txid,
      sourceOutputIndex: 2,
      sequence,
      unlockingScript: new UnlockingScript(),
    });
    unlockTx.addOutput({
      lockingScript: LockingScript.fromHex(RunarContract.buildP2PKHScript(LOCK_PKH)),
      satoshis: 800,
    });
    const sighashType = TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID;
    const preimageBytes = TransactionSignature.format({
      sourceTXID: hop1Txid,
      sourceOutputIndex: 2,
      sourceSatoshis: lockOutput.satoshis!,
      transactionVersion: unlockTx.version,
      otherInputs: [],
      outputs: unlockTx.outputs as unknown as Parameters<typeof TransactionSignature.format>[0]['outputs'],
      inputIndex: 0,
      subscript: Script.fromHex(lockScriptHex) as unknown as Parameters<
        typeof TransactionSignature.format
      >[0]['subscript'],
      inputSequence: sequence,
      lockTime: unlockHeight,
      scope: sighashType,
    });
    // Note: PrivateKey.sign() hashes its input once with SHA-256 internally,
    // so pass single-SHA256(preimage) to match BIP-143's double-SHA256 sighash.
    const singleHash = Hash.sha256(preimageBytes);
    const sig = LOCK_KEY.sign(singleHash);
    const sigHex = `${sig.toDER('hex') as string}${(sighashType & 0xff).toString(16).padStart(2, '0')}`;
    const pubKeyHex = LOCK_KEY.toPublicKey().toString();
    const preimageHex = Utils.toHex(preimageBytes);
    unlockTx.inputs[0].unlockingScript = UnlockingScript.fromHex(
      encodeMinimalPushData(sigHex) +
        encodeMinimalPushData(pubKeyHex) +
        encodeMinimalPushData(preimageHex),
    );
    return unlockTx;
  };

  // Early unlock (height 890148 < 890149) MUST FAIL
  const earlyUnlock = buildLockUnlock(890148);
  assert.equal(validateInputSpend(earlyUnlock, 0, lockScriptHex, lockOutput.satoshis!).valid, false);

  // Final sequence unlock MUST FAIL
  const finalSeqUnlock = buildLockUnlock(890149, 0xffffffff);
  assert.equal(validateInputSpend(finalSeqUnlock, 0, lockScriptHex, lockOutput.satoshis!).valid, false);

  // Mature unlock (height 890149 >= 890149, non-final sequence) MUST PASS
  const matureUnlock = buildLockUnlock(890149);
  const matureRes = validateInputSpend(matureUnlock, 0, lockScriptHex, lockOutput.satoshis!);
  assert.equal(matureRes.valid, true, `mature lockup unlock failed: ${matureRes.error}`);
});

// ---------------------------------------------------------------------------
// 3. Adversarial / negative consensus tests (EVERY invariant must fail closed)
// ---------------------------------------------------------------------------

test('adversarial Spend.validate(): rejects locktime, sequence, lockAmount, and sighash violations', () => {
  const minter = makeMinter({ supply: 10000n, sats: 1000n, blocks: 144n, lastHeight: 890000n });

  // 1. Backdated lockTime < lastHeight
  const backdated = buildValidMintTx(minter, { lockTime: 889999 });
  assert.equal(validateInputSpend(backdated.tx, 0, minter.from!.script, 1).valid, false);

  // 2. Unix timestamp lockTime >= 500_000_000 (D26 domain check)
  const timestamp = buildValidMintTx(minter, { lockTime: 890001 });
  timestamp.tx.lockTime = 500000000;
  timestamp.tx.inputs[0].unlockingScript = RunarContract.buildDirectMintUnlockingScript({
    tx: timestamp.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    lockPkhHex: LOCK_PKH,
    rewardPkhHex: REWARD_PKH,
    creatorPkhHex: CREATOR_PKH,
    lockAmount: 1000n,
    likedTxidHex: LIKED_TXID_HEX,
    appNameHex: APP_NAME_HEX,
    changePkhHex: CHANGE_PKH,
    changeAmount: 47500n,
  });
  assert.equal(validateInputSpend(timestamp.tx, 0, minter.from!.script, 1).valid, false);

  // 3. lockTime + blocks > MAX_LOCK_UNTIL_HEIGHT (8388607)
  // Build raw tx manually since buildLockupOutput validates lockUntil off-chain
  const overflowTx = buildValidMintTx(minter, { lockTime: 890001 });
  overflowTx.tx.lockTime = Number(MAX_LOCK_UNTIL_HEIGHT) - 143; // + 144 = 8388608 > 8388607
  overflowTx.tx.inputs[0].unlockingScript = RunarContract.buildDirectMintUnlockingScript({
    tx: overflowTx.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    lockPkhHex: LOCK_PKH,
    rewardPkhHex: REWARD_PKH,
    creatorPkhHex: CREATOR_PKH,
    lockAmount: 1000n,
    likedTxidHex: LIKED_TXID_HEX,
    appNameHex: APP_NAME_HEX,
    changePkhHex: CHANGE_PKH,
    changeAmount: 47500n,
  });
  assert.equal(validateInputSpend(overflowTx.tx, 0, minter.from!.script, 1).valid, false);

  // 4. Final sequence 0xffffffff (disables nLockTime)
  const finalSeq = buildValidMintTx(minter, { sequence: 0xffffffff });
  assert.equal(validateInputSpend(finalSeq.tx, 0, minter.from!.script, 1).valid, false);

  // 5. Insufficient lockAmount < sats (build raw tx with 999-sat lock output to test on-chain assert)
  const lowLock = buildValidMintTx(minter, { lockAmount: 1000n });
  lowLock.tx.outputs[2].satoshis = 999;
  lowLock.tx.inputs[0].unlockingScript = RunarContract.buildDirectMintUnlockingScript({
    tx: lowLock.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    lockPkhHex: LOCK_PKH,
    rewardPkhHex: REWARD_PKH,
    creatorPkhHex: CREATOR_PKH,
    lockAmount: 999n,
    likedTxidHex: LIKED_TXID_HEX,
    appNameHex: APP_NAME_HEX,
    changePkhHex: CHANGE_PKH,
    changeAmount: 47500n,
  });
  assert.equal(validateInputSpend(lowLock.tx, 0, minter.from!.script, 1).valid, false);

  // 5b. Non-20-byte Addr / Ripemd160 parameter rejected by on-chain width gate (#180 / #213)
  const shortPkhTx = buildValidMintTx(minter);
  const preShort = RunarContract.computePreimageHex(shortPkhTx.tx, 0, minter.from!.script, 1);
  shortPkhTx.tx.inputs[0].unlockingScript = UnlockingScript.fromHex(
    encodeMinimalPushData(minter.getCodePartHex()) +
      encodeMinimalPushData('aa'.repeat(19)) + // 19-byte lockPkh (must fail 20B width gate)
      encodeMinimalPushData(REWARD_PKH) +
      encodeMinimalPushData(CREATOR_PKH) +
      encodeMinimalScriptNumber(1000n) +
      encodeMinimalPushData(LIKED_TXID_HEX) +
      encodeMinimalPushData(APP_NAME_HEX) +
      encodeMinimalPushData(CHANGE_PKH) +
      encodeMinimalScriptNumber(47500n) +
      encodeMinimalPushData(preShort) +
      encodeMinimalScriptNumber(0n),
  );
  assert.equal(validateInputSpend(shortPkhTx.tx, 0, minter.from!.script, 1).valid, false);

  // 6. Wrong sighash type (0x41 ALL|FORKID instead of 0xc1 ANYONECANPAY_ALL)
  const wrongSighash = buildValidMintTx(minter);
  const bare = minter.from!.script.slice(RunarContract.prefixHexLength(minter.from!.script));
  const scriptCodeHex = bare.slice(4);
  const pre0x41 = Utils.toHex(
    TransactionSignature.format({
      sourceTXID: wrongSighash.tx.inputs[0].sourceTXID!,
      sourceOutputIndex: 0,
      sourceSatoshis: 1,
      transactionVersion: wrongSighash.tx.version,
      otherInputs: [
        {
          sourceTXID: wrongSighash.tx.inputs[1].sourceTXID!,
          sourceOutputIndex: 0,
          sequence: 0xffffffff,
        },
      ] as Parameters<typeof TransactionSignature.format>[0]['otherInputs'],
      outputs: wrongSighash.tx.outputs as unknown as Parameters<typeof TransactionSignature.format>[0]['outputs'],
      inputIndex: 0,
      subscript: Script.fromHex(scriptCodeHex) as unknown as Parameters<
        typeof TransactionSignature.format
      >[0]['subscript'],
      inputSequence: 0xfffffffe,
      lockTime: wrongSighash.lockTime,
      scope: TransactionSignature.SIGHASH_ALL | TransactionSignature.SIGHASH_FORKID,
    }),
  );
  const codePartHex = minter.getCodePartHex();
  wrongSighash.tx.inputs[0].unlockingScript = UnlockingScript.fromHex(
    encodeMinimalPushData(codePartHex) +
      encodeMinimalPushData(LOCK_PKH) +
      encodeMinimalPushData(REWARD_PKH) +
      encodeMinimalPushData(CREATOR_PKH) +
      encodeMinimalScriptNumber(1000n) +
      encodeMinimalPushData(LIKED_TXID_HEX) +
      encodeMinimalPushData(APP_NAME_HEX) +
      encodeMinimalPushData(CHANGE_PKH) +
      encodeMinimalScriptNumber(47500n) +
      encodeMinimalPushData(pre0x41) +
      encodeMinimalScriptNumber(0n),
  );
  assert.equal(validateInputSpend(wrongSighash.tx, 0, minter.from!.script, 1).valid, false);
});

test('adversarial Spend.validate(): rejects output tampering, forged preimage, tampered _codePart, and refresh attacks', () => {
  const minter = makeMinter({ supply: 10000n, sats: 1000n, blocks: 144n, lim: 100n, splitThreshold: 200n, lastHeight: 890000n });

  const resignMint = (tx: Transaction, changeAmount = 47500n, codePartOverride?: string) => {
    const codePartHex = codePartOverride ?? minter.getCodePartHex();
    const preimageHex = RunarContract.computePreimageHex(tx, 0, minter.from!.script, 1);
    tx.inputs[0].unlockingScript = UnlockingScript.fromHex(
      encodeMinimalPushData(codePartHex) +
        encodeMinimalPushData(LOCK_PKH) +
        encodeMinimalPushData(REWARD_PKH) +
        encodeMinimalPushData(CREATOR_PKH) +
        encodeMinimalScriptNumber(1000n) +
        encodeMinimalPushData(LIKED_TXID_HEX) +
        encodeMinimalPushData(APP_NAME_HEX) +
        encodeMinimalPushData(CHANGE_PKH) +
        encodeMinimalScriptNumber(changeAmount) +
        encodeMinimalPushData(preimageHex) +
        encodeMinimalScriptNumber(0n),
    );
  };

  // 1. Omitting second split branch
  const omitSplit = buildValidMintTx(minter);
  omitSplit.tx.outputs.splice(1, 1);
  resignMint(omitSplit.tx);
  assert.equal(validateInputSpend(omitSplit.tx, 0, minter.from!.script, 1).valid, false);

  // 2. Inflating successor minter 1Color supply (prefix or state)
  const inflateSuccessor = buildValidMintTx(minter);
  const badNext = minter.next();
  badNext.lastHeight = BigInt(inflateSuccessor.lockTime);
  inflateSuccessor.tx.outputs[0].lockingScript = LockingScript.fromHex(
    badNext.getMinterScriptHex(5000n, BigInt(inflateSuccessor.lockTime)),
  );
  resignMint(inflateSuccessor.tx);
  assert.equal(validateInputSpend(inflateSuccessor.tx, 0, minter.from!.script, 1).valid, false);

  // 3. Keeping stale lastHeight on successor minter
  const staleHeight = buildValidMintTx(minter);
  staleHeight.tx.outputs[0].lockingScript = LockingScript.fromHex(
    minter.getMinterScriptHex(4950n, minter.lastHeight),
  );
  resignMint(staleHeight.tx);
  assert.equal(validateInputSpend(staleHeight.tx, 0, minter.from!.script, 1).valid, false);

  // 4. Stealing platform fee (reducing satoshis by 1)
  const stealPlatform = buildValidMintTx(minter);
  stealPlatform.tx.outputs[5].satoshis = 499;
  resignMint(stealPlatform.tx);
  assert.equal(validateInputSpend(stealPlatform.tx, 0, minter.from!.script, 1).valid, false);

  // 5. Stealing creator fee (redirecting to attacker PKH)
  const stealCreator = buildValidMintTx(minter);
  stealCreator.tx.outputs[6].lockingScript = LockingScript.fromHex(
    RunarContract.buildP2PKHScript('99'.repeat(20)),
  );
  resignMint(stealCreator.tx);
  assert.equal(validateInputSpend(stealCreator.tx, 0, minter.from!.script, 1).valid, false);

  // 6. Inflating reward output from 100 to 101 tokens
  const inflateReward = buildValidMintTx(minter);
  inflateReward.tx.outputs[4].lockingScript = LockingScript.fromHex(
    `${RunarContract.tokenPrefix(TOKEN_ID_WIRE, 101n)}${RunarContract.buildP2PKHScript(REWARD_PKH)}`,
  );
  resignMint(inflateReward.tx);
  assert.equal(validateInputSpend(inflateReward.tx, 0, minter.from!.script, 1).valid, false);

  // 7. Shortening lockup maturity by 1 block
  const shorterLock = buildValidMintTx(minter);
  const badLockOut = RunarContract.buildLockupOutput(LOCK_PKH, 1000n, BigInt(shorterLock.lockTime) + 143n);
  shorterLock.tx.outputs[2].lockingScript = LockingScript.fromHex(badLockOut.slice(22));
  resignMint(shorterLock.tx);
  assert.equal(validateInputSpend(shorterLock.tx, 0, minter.from!.script, 1).valid, false);

  // 8. Tampering with _codePart (R-010 authentication check)
  const badCodePart = buildValidMintTx(minter);
  resignMint(badCodePart.tx, 47500n, '6a51');
  assert.equal(validateInputSpend(badCodePart.tx, 0, minter.from!.script, 1).valid, false);

  // 9. Forged preimage (BUG-100 binding check: preimage from another tx with different outputs)
  const forged = buildValidMintTx(minter);
  const legitPreimage = RunarContract.computePreimageHex(forged.tx, 0, minter.from!.script, 1);
  // Modify tx output AFTER computing preimage (preimage no longer matches tx)
  forged.tx.outputs[6].satoshis = 1;
  assert.equal(legitPreimage.length > 0, true);
  assert.equal(validateInputSpend(forged.tx, 0, minter.from!.script, 1).valid, false);

  // 10. Appending an extra unauthorized output
  const extraOut = buildValidMintTx(minter);
  extraOut.tx.addOutput({
    lockingScript: LockingScript.fromHex(RunarContract.buildP2PKHScript('99'.repeat(20))),
    satoshis: 1000,
  });
  resignMint(extraOut.tx);
  assert.equal(validateInputSpend(extraOut.tx, 0, minter.from!.script, 1).valid, false);

  // 11. Refresh with lockTime === lastHeight (must strictly advance!)
  const sameHeightRefresh = buildValidRefreshTx(minter, { lockTime: 890000 });
  assert.equal(validateInputSpend(sameHeightRefresh.tx, 0, minter.from!.script, 1).valid, false);

  // 12. Refresh with final sequence 0xffffffff
  const finalSeqRefresh = buildValidRefreshTx(minter, { lockTime: 890010, sequence: 0xffffffff });
  assert.equal(validateInputSpend(finalSeqRefresh.tx, 0, minter.from!.script, 1).valid, false);

  // 13. Refresh attempting to alter supply
  const badSupplyRefresh = buildValidRefreshTx(minter, { lockTime: 890010 });
  badSupplyRefresh.tx.outputs[0].lockingScript = LockingScript.fromHex(
    `${RunarContract.tokenPrefix(TOKEN_ID_WIRE, 9999n)}${minter.getCodePartHex()}6a${encodeNum2BinLE(9999n, 8)}${encodeNum2BinLE(890010n, 8)}`,
  );
  badSupplyRefresh.tx.inputs[0].unlockingScript = RunarContract.buildDirectRefreshUnlockingScript({
    tx: badSupplyRefresh.tx,
    inputIndex: 0,
    lockingScriptHex: minter.from!.script,
    changePkhHex: CHANGE_PKH,
    changeAmount: 9500n,
  });
  assert.equal(validateInputSpend(badSupplyRefresh.tx, 0, minter.from!.script, 1).valid, false);

  // 14. Invalid method selector (2)
  const badSelector = buildValidRefreshTx(minter, { lockTime: 890010 });
  const preRef = RunarContract.computePreimageHex(badSelector.tx, 0, minter.from!.script, 1);
  badSelector.tx.inputs[0].unlockingScript = UnlockingScript.fromHex(
    encodeMinimalPushData(minter.getCodePartHex()) +
      encodeMinimalPushData(CHANGE_PKH) +
      encodeMinimalScriptNumber(9500n) +
      encodeMinimalPushData(preRef) +
      encodeMinimalScriptNumber(2n),
  );
  assert.equal(validateInputSpend(badSelector.tx, 0, minter.from!.script, 1).valid, false);
});
