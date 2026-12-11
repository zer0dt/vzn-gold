import {
  StatefulSmartContract,
  assert,
  toByteString,
  len,
  cat,
  left,
  split,
  num2bin,
  bin2num,
  currentBlockHeight,
  extractSequence,
  extractScriptCode,
} from 'runar-lang';
import type { Addr, ByteString } from 'runar-lang';

/**
 * LockLikeMint1ColorParallelRunar
 *
 * Rúnar port of `LockLikeMint1ColorParallel` (1Color / BRC-162 parallel fractal
 * lock-like minter).
 *
 * Every minter UTXO carries the exact locking script layout:
 *
 *   <1Color prefix> OP_NOP OP_CODESEPARATOR <compiled contract body> OP_RETURN <supply:8LE> <lastHeight:8LE>
 *
 * where `<1Color prefix>` is:
 *
 *   <"BSV21"> <36-byte token id> OP_2DROP <amount> OP_0 OP_2DROP
 *
 * Public methods (both `SIGHASH_ALL | SIGHASH_ANYONECANPAY | SIGHASH_FORKID` = 0xc1):
 * - `mint` (method index 0):
 *     Enforces output order:
 *       1. up to two successor minter outputs (1 sat each, 1Color-prefixed, updated state)
 *       2. canonical OP_PUSH_TX lockup output (`lockAmount` sats to `lockPkh` until `locktime + blocks`)
 *       3. BSocial MAP like output (0 sats, `OP_FALSE OP_RETURN ...`)
 *       4. 1Color token reward output (1 sat, 1Color-prefixed P2PKH to `rewardPkh`)
 *       5. flat platform BSV fee output (`platformFeeOutput`)
 *       6. flat creator BSV fee output (`creatorFeeSats` to `creatorPkh`)
 *       7. optional BSV P2PKH change output (omitted when `_changeAmount === 0n`)
 * - `refresh` (method index 1):
 *     Permissionless height advance for idle branches. Enforces output order:
 *       1. refreshed minter output (1 sat, same `supply`, updated `lastHeight`)
 *       2. optional BSV P2PKH change output (omitted when `_changeAmount === 0n`)
 */
export class LockLikeMint1ColorParallelRunar extends StatefulSmartContract {
  // Deploy outpoint on the 1Color (BRC-162) wire: internal-order txid || uint32 LE vout (36 bytes).
  readonly id: ByteString;

  // Remaining token supply for this branch (mutable 8-byte LE state word, max 2^63 - 1).
  supply: bigint;

  // Minimum satoshis to lock for a qualifying like.
  readonly sats: bigint;

  // Lock duration in blocks.
  readonly blocks: bigint;

  // Token reward minted per qualifying lock-like (capped at remaining `supply`).
  readonly lim: bigint;

  // Remaining supply threshold at or above which the successor minter splits into two branches.
  readonly splitThreshold: bigint;

  // Monotonic block height floor preventing stale-branch nLockTime backdating.
  lastHeight: bigint;

  // Flat serialized BSV output paid to the platform on every mint (8-byte LE amount || varint || script).
  readonly platformFeeOutput: ByteString;

  // Flat BSV satoshi amount paid to `creatorPkh` on every mint.
  readonly creatorFeeSats: bigint;

  constructor(
    id: ByteString,
    supply: bigint,
    sats: bigint,
    blocks: bigint,
    lim: bigint,
    splitThreshold: bigint,
    lastHeight: bigint,
    platformFeeOutput: ByteString,
    creatorFeeSats: bigint,
  ) {
    super(
      id,
      supply,
      sats,
      blocks,
      lim,
      splitThreshold,
      lastHeight,
      platformFeeOutput,
      creatorFeeSats,
    );
    this.id = id;
    this.supply = supply;
    this.sats = sats;
    this.blocks = blocks;
    this.lim = lim;
    this.splitThreshold = splitThreshold;
    this.lastHeight = lastHeight;
    this.platformFeeOutput = platformFeeOutput;
    this.creatorFeeSats = creatorFeeSats;
  }

  /** @sighash ALL|ANYONECANPAY|FORKID */
  public mint(
    lockPkh: Addr,
    rewardPkh: Addr,
    creatorPkh: Addr,
    lockAmount: bigint,
    likedTxid: ByteString,
    appName: ByteString,
  ) {
    // currentBlockHeight() reads extractLocktime(this.txPreimage) and pins < 500000000n (block-height domain).
    const locktime = currentBlockHeight();
    assert(locktime >= this.lastHeight);
    // Max positive signed 3-byte Bitcoin Script integer (0x7fffff), because buildLockupScript uses 3-byte num2bin.
    assert(locktime + this.blocks <= 8388607n);
    assert(extractSequence(this.txPreimage) < 4294967295n);
    assert(lockAmount >= this.sats);
    assert(this.supply > 0n);

    const reward = this.calculateReward(lockAmount);
    assert(reward > 0n);
    const remainingSupply = this.supply - reward;

    const willSplit = remainingSupply >= this.splitThreshold;
    const firstSupply = remainingSupply > 0n
      ? (willSplit ? (remainingSupply + 1n) / 2n : remainingSupply)
      : 0n;
    const secondSupply = remainingSupply > 0n && willSplit
      ? remainingSupply - firstSupply
      : 0n;

    const codePart = this.extractBareCodePart(extractScriptCode(this.txPreimage));

    const firstScript = this.buildMinterScript(
      codePart,
      firstSupply > 0n ? firstSupply : 1n,
      locktime,
    );
    const secondScript = this.buildMinterScript(
      codePart,
      secondSupply > 0n ? secondSupply : 1n,
      locktime,
    );

    if (firstSupply > 0n) {
      this.addRawOutput(1n, firstScript);
    }
    if (secondSupply > 0n) {
      this.addRawOutput(1n, secondScript);
    }

    const lockUntil = locktime + this.blocks;
    this.addRawOutput(lockAmount, this.buildLockupScript(lockPkh, lockUntil));
    this.addRawOutput(0n, this.buildBsocialLikeScript(appName, likedTxid));
    this.addRawOutput(1n, this.buildRewardScript(rewardPkh, reward));

    const platformFeeSats = bin2num(cat(left(this.platformFeeOutput, 8n), toByteString('00')));
    const platformFeeScript = this.stripCompactSize(split(this.platformFeeOutput, 8n));
    this.addRawOutput(platformFeeSats, platformFeeScript);

    this.addRawOutput(this.creatorFeeSats, this.buildP2PKHScript(creatorPkh));
  }

  /** @sighash ALL|ANYONECANPAY|FORKID */
  public refresh() {
    const locktime = currentBlockHeight();
    assert(locktime > this.lastHeight);
    assert(locktime + this.blocks <= 8388607n);
    assert(extractSequence(this.txPreimage) < 4294967295n);
    assert(this.supply > 0n);

    const codePart = this.extractBareCodePart(extractScriptCode(this.txPreimage));
    this.addRawOutput(1n, this.buildMinterScript(codePart, this.supply, locktime));
  }

  private calculateReward(lockAmount: bigint): bigint {
    const baseReward = lockAmount >= this.sats ? this.lim : 0n;
    return this.supply < baseReward ? this.supply : baseReward;
  }

  /** Strip a Bitcoin CompactSize varint prefix (<253: 1B, 0xfd: 3B, 0xfe: 5B). */
  private stripCompactSize(data: ByteString): ByteString {
    const firstByte = bin2num(cat(left(data, 1n), toByteString('00')));
    assert(firstByte <= 254n);
    return firstByte < 253n
      ? split(data, 1n)
      : (firstByte === 253n ? split(data, 3n) : split(data, 5n));
  }

  /**
   * Recover `OP_NOP OP_CODESEPARATOR <contractBody>` from the authenticated BIP-143 `scriptCode`.
   *
   * `scriptCode` begins immediately after the script-level `OP_NOP OP_CODESEPARATOR` (`61ab`)
   * and ends with `OP_RETURN` (`6a`) + 16 bytes of fixed-width state (`supply` 8B + `lastHeight` 8B).
   */
  private extractBareCodePart(varintScriptCode: ByteString): ByteString {
    const raw = this.stripCompactSize(varintScriptCode);
    const rawLen = len(raw);
    assert(rawLen > 17n);
    const body = left(raw, rawLen - 17n);
    return cat(toByteString('61ab'), body);
  }

  /** Successor minter locking script carrying `(nextSupply, newLastHeight)` with its 1Color prefix. */
  private buildMinterScript(
    codePart: ByteString,
    nextSupply: bigint,
    newLastHeight: bigint,
  ): ByteString {
    const prefix = this.tokenPrefix(this.id, nextSupply);
    const stateTail = cat(
      cat(toByteString('6a'), num2bin(nextSupply, 8n)),
      num2bin(newLastHeight, 8n),
    );
    return cat(cat(prefix, codePart), stateTail);
  }

  /** 1Color token reward locking script: `<1Color prefix> <P2PKH(rewardPkh)>`. */
  private buildRewardScript(rewardPkh: Addr, amount: bigint): ByteString {
    return cat(this.tokenPrefix(this.id, amount), this.buildP2PKHScript(rewardPkh));
  }

  /** Standard 25-byte P2PKH locking script: `OP_DUP OP_HASH160 <20B pkh> OP_EQUALVERIFY OP_CHECKSIG`. */
  private buildP2PKHScript(pkh: Addr): ByteString {
    return cat(cat(toByteString('76a914'), pkh), toByteString('88ac'));
  }

  /** 1Color (BRC-162) value prefix: `<"BSV21"> <id> OP_2DROP <amount> OP_0 OP_2DROP`. */
  private tokenPrefix(id: ByteString, amount: bigint): ByteString {
    return cat(
      cat(
        cat(toByteString('054253563231'), this.pushData(id)),
        toByteString('6d'),
      ),
      cat(this.pushAmount(amount), toByteString('006d')),
    );
  }

  /** Minimal Bitcoin Script number push: OP_1..OP_16, else minimal LE sign-magnitude push. */
  private pushAmount(amount: bigint): ByteString {
    assert(amount > 0n);
    assert(amount <= 9223372036854775807n);
    return amount <= 16n
      ? num2bin(amount + 80n, 1n)
      : amount <= 127n
        ? cat(toByteString('01'), num2bin(amount, 1n))
        : amount <= 32767n
          ? cat(toByteString('02'), num2bin(amount, 2n))
          : amount <= 8388607n
            ? cat(toByteString('03'), num2bin(amount, 3n))
            : amount <= 2147483647n
              ? cat(toByteString('04'), num2bin(amount, 4n))
              : amount <= 549755813887n
                ? cat(toByteString('05'), num2bin(amount, 5n))
                : amount <= 140737488355327n
                  ? cat(toByteString('06'), num2bin(amount, 6n))
                  : amount <= 36028797018963967n
                    ? cat(toByteString('07'), num2bin(amount, 7n))
                    : cat(toByteString('08'), num2bin(amount, 8n));
  }

  /** Direct 1-byte length-prefixed push (0..75 bytes). */
  private pushData(data: ByteString): ByteString {
    const dataLen = len(data);
    assert(dataLen <= 75n);
    return cat(num2bin(dataLen, 1n), data);
  }

  /**
   * BSocial MAP like output script:
   * `OP_FALSE OP_RETURN <"1PuQa7K62MiKCtssSLKy1kh56WWU7MtUR5"> <"SET"> <"app"> <appName> <"type"> <"like"> <"tx"> <likedTxid>`
   */
  private buildBsocialLikeScript(appName: ByteString, likedTxid: ByteString): ByteString {
    return cat(
      cat(
        toByteString(
          '006a223150755161374b36324d694b43747373534c4b79316b683536575755374d745552350353455403617070',
        ),
        this.pushData(appName),
      ),
      cat(
        toByteString('0474797065046c696b65027478'),
        this.pushData(likedTxid),
      ),
    );
  }

  /**
   * Canonical OP_PUSH_TX time-locked BSV output script.
   * Byte-for-byte identical to `LockLikeMint1ColorParallel.buildLockupOutput`
   * (canonical template / vzn-gold `unlockCoins`).
   */
  private buildLockupScript(lockPkh: Addr, lockUntil: bigint): ByteString {
    return cat(
      cat(
        cat(
          toByteString(
            '2097dfd76851bf465e8f715593b217714858bbe9570ff3bd5e33840a34e20ff0262102ba79df5f8ae7604a9830f03c7933028186aede0675a16f025dc4f8be8eec0382201008ce7480da41702918d1ec8e6849ba32b4d65b1e40dc669c31a1e6306b266c000014',
          ),
          lockPkh,
        ),
        cat(toByteString('03'), num2bin(lockUntil, 3n)),
      ),
      toByteString(
        '610079040065cd1d9f690079547a75537a537a537a5179537a75527a527a7575615579014161517957795779210ac407f0e4bd44bfc207355a778b046225a7068fc59ee7eda43ad905aadbffc800206c266b30e6a1319c66dc401e5bd6b432ba49688eecd118297041da8074ce081059795679615679aa0079610079517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01007e81517a75615779567956795679567961537956795479577995939521414136d08c5ed2bf3ba048afe6dcaebafeffffffffffffffffffffffffffffff00517951796151795179970079009f63007952799367007968517a75517a75517a7561527a75517a517951795296a0630079527994527a75517a6853798277527982775379012080517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01205279947f7754537993527993013051797e527e54797e58797e527e53797e52797e57797e0079517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a756100795779ac517a75517a75517a75517a75517a75517a75517a75517a75517a7561517a75517a756169557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a7561040065cd1d9f6955796100796100798277517951790128947f755179012c947f77517a75517a756161007901007e81517a7561517a756105ffffffff009f69557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a75615279a2695679a95179876957795779ac7777777777777777',
      ),
    );
  }
}
