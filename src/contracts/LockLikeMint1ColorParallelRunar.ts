import {
  LockingScript,
  Script,
  Transaction,
  TransactionSignature,
  UnlockingScript,
  Utils,
} from '@bsv/sdk';
import defaultArtifact from '../../artifacts/LockLikeMint1ColorParallelRunar.json';

/**
 * Runtime wrapper, script codec, and transaction/unlock builder for the Rúnar
 * `LockLikeMint1ColorParallelRunar` smart contract (`src/contracts/LockLikeMint1ColorParallelRunar.runar.ts`).
 *
 * Uses `@bsv/sdk` exclusively (no `scrypt-ts` dependency) and mirrors the full
 * functionality and byte-level output format of `LockLikeMint1ColorParallel`.
 *
 * On-chain minter locking script layout:
 *
 *   <1Color prefix> 61 ab <compiled contract body> 6a <supply:8LE> <lastHeight:8LE>
 *
 * where `<1Color prefix>` is:
 *
 *   054253563231 <pushData(36-byte id)> 6d <pushAmount(supply)> 00 6d
 */

export type RunarConstructorSlot = {
  paramIndex: number;
  byteOffset: number;
  name?: string;
  type?: string;
  valueEncoding?: string;
  fixedValueByteLength?: number;
};

export type RunarStateField = {
  name: string;
  type: string;
  index: number;
  encoding?: string;
  byteLength?: number;
  byteOffset?: number;
  tailOffset?: number;
};

export type RunarABIParam = {
  name: string;
  type: string;
};

export type RunarABIMethod = {
  name: string;
  params: RunarABIParam[];
  isPublic: boolean;
  sigHashType?: number;
  usesCodePart?: boolean;
};

export type RunarArtifactData = {
  version: string;
  compilerVersion: string;
  contractName: string;
  parentClass?: string;
  abi: {
    constructor: { params: RunarABIParam[] };
    methods: RunarABIMethod[];
  };
  script: string;
  asm?: string;
  stateFields?: RunarStateField[];
  constructorSlots?: RunarConstructorSlot[];
  codeSeparatorIndex?: number;
  codeSeparatorIndices?: number[];
};

export type MinterUtxo = {
  txId: string;
  outputIndex: number;
  script: string;
  satoshis: number;
};

export type RunarMethodCallOptions = {
  lockTime: number;
  sequence: number;
  changeAddress?: string;
};

export type RunarBuiltMintTx = {
  tx: Transaction;
  atInputIndex: 0;
  successorSupplies: bigint[];
};

export type RunarBuiltRefreshTx = {
  tx: Transaction;
  atInputIndex: 0;
};

export type DirectRunarMintUnlockParams = {
  tx: Transaction;
  inputIndex?: number;
  /** Full locking script of the spent minter UTXO (including 1Color prefix). */
  lockingScriptHex: string;
  /** Satoshi value of the spent minter UTXO (always 1 sat for 1Color minters). */
  satoshis?: number;
  /** 20-byte hex pubkey hash receiving the locked sats. */
  lockPkhHex: string;
  /** 20-byte hex pubkey hash receiving the minted 1Color token reward. */
  rewardPkhHex: string;
  /** 20-byte hex pubkey hash receiving the creator BSV fee. */
  creatorPkhHex: string;
  /** Locked satoshi amount (bigint). */
  lockAmount: bigint;
  /** Hex-encoded liked txid bytes (matching UTF-8 hex of post txid). */
  likedTxidHex: string;
  /** Hex-encoded app name bytes (matching UTF-8 hex of app name). */
  appNameHex: string;
  /** 20-byte hex pubkey hash for the change output (must be 20 bytes even when changeAmount is BigInt(0)). */
  changePkhHex?: string;
  /** Change output satoshis (BigInt(0) when there is no change output). */
  changeAmount: bigint;
};

export type DirectRunarRefreshUnlockParams = {
  tx: Transaction;
  inputIndex?: number;
  /** Full locking script of the spent minter UTXO (including 1Color prefix). */
  lockingScriptHex: string;
  /** Satoshi value of the spent minter UTXO (always 1 sat for 1Color minters). */
  satoshis?: number;
  /** 20-byte hex pubkey hash for the change output (must be 20 bytes even when changeAmount is BigInt(0)). */
  changePkhHex?: string;
  /** Change output satoshis (BigInt(0) when there is no change output). */
  changeAmount: bigint;
};

/** SIGHASH_ALL (0x01) | SIGHASH_FORKID (0x40) | SIGHASH_ANYONECANPAY (0x80) = 0xc1. */
export const SIGHASH_ANYONECANPAY_ALL =
  TransactionSignature.SIGHASH_ALL |
  TransactionSignature.SIGHASH_FORKID |
  TransactionSignature.SIGHASH_ANYONECANPAY;

/** Max positive signed 3-byte Bitcoin Script integer (0x7fffff). */
export const MAX_LOCK_UNTIL_HEIGHT = BigInt(8388607);

/** Max positive signed 8-byte Rúnar state integer (2^63 - 1). */
export const MAX_RUNAR_STATE_SUPPLY = BigInt("9223372036854775807");

/** Canonical OP_PUSH_TX lockup script prefix (101 bytes, up to and including `14` before lockPkh). */
export const LOCK_SCRIPT_PREFIX =
  '2097dfd76851bf465e8f715593b217714858bbe9570ff3bd5e33840a34e20ff0262102ba79df5f8ae7604a9830f03c7933028186aede0675a16f025dc4f8be8eec0382201008ce7480da41702918d1ec8e6849ba32b4d65b1e40dc669c31a1e6306b266c000014';

/** Canonical OP_PUSH_TX lockup script suffix (672 bytes, immediately following 3-byte lockUntil). */
export const LOCK_SCRIPT_SUFFIX =
  '610079040065cd1d9f690079547a75537a537a537a5179537a75527a527a7575615579014161517957795779210ac407f0e4bd44bfc207355a778b046225a7068fc59ee7eda43ad905aadbffc800206c266b30e6a1319c66dc401e5bd6b432ba49688eecd118297041da8074ce081059795679615679aa0079610079517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01007e81517a75615779567956795679567961537956795479577995939521414136d08c5ed2bf3ba048afe6dcaebafeffffffffffffffffffffffffffffff00517951796151795179970079009f63007952799367007968517a75517a75517a7561527a75517a517951795296a0630079527994527a75517a6853798277527982775379012080517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f517f7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e7c7e01205279947f7754537993527993013051797e527e54797e58797e527e53797e52797e57797e0079517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a75517a756100795779ac517a75517a75517a75517a75517a75517a75517a75517a75517a7561517a75517a756169557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a7561040065cd1d9f6955796100796100798277517951790128947f755179012c947f77517a75517a756161007901007e81517a7561517a756105ffffffff009f69557961007961007982775179517954947f75517958947f77517a75517a756161007901007e81517a7561517a75615279a2695679a95179876957795779ac7777777777777777';

const MAP_LIKE_PART1_HEX =
  '006a223150755161374b36324d694b43747373534c4b79316b683536575755374d745552350353455403617070';
const MAP_LIKE_PART2_HEX = '0474797065046c696b65027478';
const BSV21_TAG_HEX = '054253563231';
const ZERO_PKH_HEX = '00'.repeat(20);

function assertEvenHex(hex: string, label: string): string {
  const clean = hex.toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    throw new Error(`${label} must be an even-length hex string`);
  }
  return clean;
}

function assertPkhHex(pkhHex: string, label: string): string {
  const clean = assertEvenHex(pkhHex, label);
  if (clean.length !== 40) {
    throw new Error(`${label} must be 20 bytes (40 hex chars), got ${clean.length / 2} bytes`);
  }
  return clean;
}

/** Encode a UTF-8 string to lowercase hex (browser- and Node-safe). */
export function utf8ToHex(text: string): string {
  return Utils.toHex(Utils.toArray(text, 'utf8'));
}

/** Encode a signed integer into fixed-width little-endian sign-magnitude bytes (matches OP_NUM2BIN). */
export function encodeNum2BinLE(n: bigint, width: number): string {
  const limit = BigInt(1) << BigInt(8 * width - 1);
  if (n >= limit || n <= -limit) {
    throw new Error(`Value ${n} does not fit in ${width}-byte signed LE script integer`);
  }
  const bytes = new Uint8Array(width);
  const negative = n < BigInt(0);
  let absVal = negative ? -n : n;
  for (let i = 0; i < width && absVal > BigInt(0); i++) {
    bytes[i] = Number(absVal & BigInt(0xff));
    absVal >>= BigInt(8);
  }
  if (negative) {
    bytes[width - 1] |= 0x80;
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Decode fixed-width little-endian sign-magnitude bytes (inverse of `encodeNum2BinLE`). */
export function decodeNum2BinLE(hex: string): bigint {
  if (hex.length === 0) return BigInt(0);
  const bytes: number[] = [];
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.slice(i, i + 2), 16));
  }
  const negative = (bytes[bytes.length - 1] & 0x80) !== 0;
  bytes[bytes.length - 1] &= 0x7f;
  let result = BigInt(0);
  for (let i = bytes.length - 1; i >= 0; i--) {
    result = (result << BigInt(8)) | BigInt(bytes[i]);
  }
  if (result === BigInt(0)) return BigInt(0);
  return negative ? -result : result;
}

/** Encode a Bitcoin CompactSize varint for a byte length. */
export function encodeCompactSize(byteLen: number): string {
  if (byteLen < 0 || !Number.isInteger(byteLen)) {
    throw new Error(`Invalid CompactSize length: ${byteLen}`);
  }
  if (byteLen < 0xfd) {
    return byteLen.toString(16).padStart(2, '0');
  }
  if (byteLen <= 0xffff) {
    const lo = (byteLen & 0xff).toString(16).padStart(2, '0');
    const hi = ((byteLen >> 8) & 0xff).toString(16).padStart(2, '0');
    return `fd${lo}${hi}`;
  }
  if (byteLen <= 0xffffffff) {
    const b0 = (byteLen & 0xff).toString(16).padStart(2, '0');
    const b1 = ((byteLen >>> 8) & 0xff).toString(16).padStart(2, '0');
    const b2 = ((byteLen >>> 16) & 0xff).toString(16).padStart(2, '0');
    const b3 = ((byteLen >>> 24) & 0xff).toString(16).padStart(2, '0');
    return `fe${b0}${b1}${b2}${b3}`;
  }
  throw new Error(`CompactSize > 32-bit unsupported: ${byteLen}`);
}

/**
 * Minimal Bitcoin Script push-data encoding (MINIMALDATA compliant, matching `runar-sdk`).
 */
export function encodeMinimalPushData(dataHex: string): string {
  const clean = assertEvenHex(dataHex, 'pushData');
  if (clean.length === 0) return '00';
  const byteLen = clean.length / 2;
  if (byteLen === 1) {
    const b = parseInt(clean, 16);
    if (b >= 0x01 && b <= 0x10) return (0x50 + b).toString(16).padStart(2, '0');
    if (b === 0x81) return '4f';
  }
  if (byteLen <= 75) {
    return byteLen.toString(16).padStart(2, '0') + clean;
  }
  if (byteLen <= 0xff) {
    return `4c${byteLen.toString(16).padStart(2, '0')}${clean}`;
  }
  if (byteLen <= 0xffff) {
    const lo = (byteLen & 0xff).toString(16).padStart(2, '0');
    const hi = ((byteLen >> 8) & 0xff).toString(16).padStart(2, '0');
    return `4d${lo}${hi}${clean}`;
  }
  const b0 = (byteLen & 0xff).toString(16).padStart(2, '0');
  const b1 = ((byteLen >>> 8) & 0xff).toString(16).padStart(2, '0');
  const b2 = ((byteLen >>> 16) & 0xff).toString(16).padStart(2, '0');
  const b3 = ((byteLen >>> 24) & 0xff).toString(16).padStart(2, '0');
  return `4e${b0}${b1}${b2}${b3}${clean}`;
}

/**
 * Minimal Bitcoin Script integer push (OP_0, OP_1NEGATE, OP_1..OP_16, or minimal LE sign-magnitude push).
 */
export function encodeMinimalScriptNumber(n: bigint): string {
  if (n === BigInt(0)) return '00';
  if (n >= BigInt(1) && n <= BigInt(16)) return (0x50 + Number(n)).toString(16);
  if (n === -BigInt(1)) return '4f';
  const negative = n < BigInt(0);
  let absVal = negative ? -n : n;
  const bytes: number[] = [];
  while (absVal > BigInt(0)) {
    bytes.push(Number(absVal & BigInt(0xff)));
    absVal >>= BigInt(8);
  }
  if ((bytes[bytes.length - 1] & 0x80) !== 0) {
    bytes.push(negative ? 0x80 : 0x00);
  } else if (negative) {
    bytes[bytes.length - 1] |= 0x80;
  }
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return encodeMinimalPushData(hex);
}

/** Walk a bare Rúnar script hex and return the hex offset of the state-separating OP_RETURN (0x6a), or -1. */
export function findOpReturnHexOffset(scriptHex: string): number {
  let offset = 0;
  const len = scriptHex.length;
  while (offset + 2 <= len) {
    const opcode = parseInt(scriptHex.slice(offset, offset + 2), 16);
    if (opcode === 0x6a) return offset;
    if (opcode >= 0x01 && opcode <= 0x4b) {
      offset += 2 + opcode * 2;
    } else if (opcode === 0x4c) {
      if (offset + 4 > len) break;
      const pushLen = parseInt(scriptHex.slice(offset + 2, offset + 4), 16);
      offset += 4 + pushLen * 2;
    } else if (opcode === 0x4d) {
      if (offset + 6 > len) break;
      const lo = parseInt(scriptHex.slice(offset + 2, offset + 4), 16);
      const hi = parseInt(scriptHex.slice(offset + 4, offset + 6), 16);
      offset += 6 + (lo | (hi << 8)) * 2;
    } else if (opcode === 0x4e) {
      if (offset + 10 > len) break;
      const b0 = parseInt(scriptHex.slice(offset + 2, offset + 4), 16);
      const b1 = parseInt(scriptHex.slice(offset + 4, offset + 6), 16);
      const b2 = parseInt(scriptHex.slice(offset + 6, offset + 8), 16);
      const b3 = parseInt(scriptHex.slice(offset + 8, offset + 10), 16);
      const pushLen = (b0 | (b1 << 8) | (b2 << 16)) + b3 * 0x1000000;
      offset += 10 + pushLen * 2;
    } else {
      offset += 2;
    }
  }
  return -1;
}

function readScriptElement(
  hex: string,
  offset: number,
): { opcode: number; dataHex: string; totalHexChars: number } {
  if (offset + 2 > hex.length) {
    throw new Error(`Truncated script at hex offset ${offset}`);
  }
  const opcode = parseInt(hex.slice(offset, offset + 2), 16);
  if (opcode === 0x00) return { opcode, dataHex: '', totalHexChars: 2 };
  if (opcode >= 0x01 && opcode <= 0x4b) {
    const dataLen = opcode * 2;
    if (offset + 2 + dataLen > hex.length) {
      throw new Error(`Truncated direct push at hex offset ${offset}`);
    }
    return { opcode, dataHex: hex.slice(offset + 2, offset + 2 + dataLen), totalHexChars: 2 + dataLen };
  }
  if (opcode === 0x4c) {
    if (offset + 4 > hex.length) throw new Error(`Truncated OP_PUSHDATA1 at hex offset ${offset}`);
    const dataLen = parseInt(hex.slice(offset + 2, offset + 4), 16) * 2;
    if (offset + 4 + dataLen > hex.length) throw new Error(`Truncated OP_PUSHDATA1 payload at ${offset}`);
    return { opcode, dataHex: hex.slice(offset + 4, offset + 4 + dataLen), totalHexChars: 4 + dataLen };
  }
  if (opcode === 0x4d) {
    if (offset + 6 > hex.length) throw new Error(`Truncated OP_PUSHDATA2 at hex offset ${offset}`);
    const lo = parseInt(hex.slice(offset + 2, offset + 4), 16);
    const hi = parseInt(hex.slice(offset + 4, offset + 6), 16);
    const dataLen = (lo | (hi << 8)) * 2;
    if (offset + 6 + dataLen > hex.length) throw new Error(`Truncated OP_PUSHDATA2 payload at ${offset}`);
    return { opcode, dataHex: hex.slice(offset + 6, offset + 6 + dataLen), totalHexChars: 6 + dataLen };
  }
  if (opcode === 0x4e) {
    if (offset + 10 > hex.length) throw new Error(`Truncated OP_PUSHDATA4 at hex offset ${offset}`);
    const b0 = parseInt(hex.slice(offset + 2, offset + 4), 16);
    const b1 = parseInt(hex.slice(offset + 4, offset + 6), 16);
    const b2 = parseInt(hex.slice(offset + 6, offset + 8), 16);
    const b3 = parseInt(hex.slice(offset + 8, offset + 10), 16);
    const dataLen = ((b0 | (b1 << 8) | (b2 << 16)) + b3 * 0x1000000) * 2;
    if (offset + 10 + dataLen > hex.length) throw new Error(`Truncated OP_PUSHDATA4 payload at ${offset}`);
    return { opcode, dataHex: hex.slice(offset + 10, offset + 10 + dataLen), totalHexChars: 10 + dataLen };
  }
  return { opcode, dataHex: '', totalHexChars: 2 };
}

function isPushOpcode(opcode: number): boolean {
  return opcode <= 0x4f || (opcode >= 0x51 && opcode <= 0x60);
}

function decodeConstructorElement(opcode: number, dataHex: string, type: string): bigint | string {
  if (type === 'bigint' || type === 'int') {
    if (opcode === 0x00) return BigInt(0);
    if (opcode >= 0x51 && opcode <= 0x60) return BigInt(opcode - 0x50);
    if (opcode === 0x4f) return -BigInt(1);
    return decodeNum2BinLE(dataHex);
  }
  if (opcode >= 0x51 && opcode <= 0x60) {
    return (opcode - 0x50).toString(16).padStart(2, '0');
  }
  if (opcode === 0x4f) return '81';
  return dataHex.toLowerCase();
}

function parseSerializedOutput(outputHex: string): { satoshis: number; scriptHex: string } {
  const clean = assertEvenHex(outputHex, 'serialized output');
  if (clean.length < 18) {
    throw new Error('Serialized output too short');
  }
  const satoshisBig = decodeNum2BinLE(`${clean.slice(0, 16)}00`);
  const satoshis = Number(satoshisBig);
  let pos = 16;
  const marker = parseInt(clean.slice(pos, pos + 2), 16);
  let scriptByteLen: number;
  if (marker < 0xfd) {
    scriptByteLen = marker;
    pos += 2;
  } else if (marker === 0xfd) {
    const lo = parseInt(clean.slice(pos + 2, pos + 4), 16);
    const hi = parseInt(clean.slice(pos + 4, pos + 6), 16);
    scriptByteLen = lo | (hi << 8);
    pos += 6;
  } else if (marker === 0xfe) {
    const b0 = parseInt(clean.slice(pos + 2, pos + 4), 16);
    const b1 = parseInt(clean.slice(pos + 4, pos + 6), 16);
    const b2 = parseInt(clean.slice(pos + 6, pos + 8), 16);
    const b3 = parseInt(clean.slice(pos + 8, pos + 10), 16);
    scriptByteLen = (b0 | (b1 << 8) | (b2 << 16)) + b3 * 0x1000000;
    pos += 10;
  } else {
    throw new Error('Unsupported 64-bit CompactSize in serialized output');
  }
  const scriptHex = clean.slice(pos);
  if (scriptHex.length !== scriptByteLen * 2) {
    throw new Error(
      `Serialized output script length mismatch: declared ${scriptByteLen} bytes, got ${scriptHex.length / 2} bytes`,
    );
  }
  return { satoshis, scriptHex };
}

export class LockLikeMint1ColorParallelRunar {
  static readonly MAX_LOCK_UNTIL_HEIGHT: bigint = MAX_LOCK_UNTIL_HEIGHT;
  static readonly MAX_STATE_SUPPLY: bigint = MAX_RUNAR_STATE_SUPPLY;

  private static _artifact: RunarArtifactData = defaultArtifact as RunarArtifactData;

  readonly id: string;
  supply: bigint;
  readonly sats: bigint;
  readonly blocks: bigint;
  readonly lim: bigint;
  readonly splitThreshold: bigint;
  lastHeight: bigint;
  readonly platformFeeOutput: string;
  readonly creatorFeeSats: bigint;

  from?: MinterUtxo;
  private _cachedCodePartHex?: string;

  constructor(
    id: string,
    supply: bigint,
    sats: bigint,
    blocks: bigint,
    lim: bigint,
    splitThreshold: bigint,
    lastHeight: bigint,
    platformFeeOutput: string,
    creatorFeeSats: bigint,
  ) {
    const cleanId = assertEvenHex(id, 'id');
    if (cleanId.length !== 72) {
      throw new Error('token id must be a 36-byte outpoint');
    }
    if (supply <= BigInt(0)) {
      throw new Error('supply must be positive');
    }
    if (supply > MAX_RUNAR_STATE_SUPPLY) {
      throw new Error('supply must fit Rúnar 8-byte state integer (2^63 - 1)');
    }
    if (lim <= BigInt(0)) {
      throw new Error('reward limit must be positive');
    }
    if (creatorFeeSats <= BigInt(0)) {
      throw new Error('creator fee must be positive');
    }
    if (lastHeight < BigInt(0) || lastHeight >= BigInt(500000000)) {
      throw new Error('lastHeight must be in [0, 500000000)');
    }
    const cleanPlatformFee = assertEvenHex(platformFeeOutput, 'platformFeeOutput');
    // Validate that platformFeeOutput is a well-formed serialized transaction output.
    parseSerializedOutput(cleanPlatformFee);

    this.id = cleanId;
    this.supply = supply;
    this.sats = sats;
    this.blocks = blocks;
    this.lim = lim;
    this.splitThreshold = splitThreshold;
    this.lastHeight = lastHeight;
    this.platformFeeOutput = cleanPlatformFee;
    this.creatorFeeSats = creatorFeeSats;
  }

  static get artifact(): RunarArtifactData {
    return LockLikeMint1ColorParallelRunar._artifact;
  }

  static loadArtifact(artifact: RunarArtifactData): void {
    LockLikeMint1ColorParallelRunar._artifact = artifact;
  }

  /** Create a cloned instance for constructing a successor minter state. */
  next(): LockLikeMint1ColorParallelRunar {
    const copy = new LockLikeMint1ColorParallelRunar(
      this.id,
      this.supply,
      this.sats,
      this.blocks,
      this.lim,
      this.splitThreshold,
      this.lastHeight,
      this.platformFeeOutput,
      this.creatorFeeSats,
    );
    copy._cachedCodePartHex = this._cachedCodePartHex;
    return copy;
  }

  calculateReward(lockAmount: bigint): bigint {
    let reward = BigInt(0);
    if (lockAmount >= this.sats) {
      reward = this.lim;
    }
    if (this.supply < reward) {
      reward = this.supply;
    }
    return reward;
  }

  /**
   * Build the deployed Rúnar code part (`61ab <compiled contract body>` with all
   * readonly constructor slots spliced in, without the 1Color prefix or `6a <state>`).
   */
  getCodePartHex(): string {
    if (this._cachedCodePartHex) return this._cachedCodePartHex;
    const artifact = LockLikeMint1ColorParallelRunar._artifact;
    const ctorArgs: Array<bigint | string> = [
      this.id,
      this.supply,
      this.sats,
      this.blocks,
      this.lim,
      this.splitThreshold,
      this.lastHeight,
      this.platformFeeOutput,
      this.creatorFeeSats,
    ];

    let script = artifact.script.toLowerCase();
    const slots = [...(artifact.constructorSlots ?? [])].sort((a, b) => b.byteOffset - a.byteOffset);
    for (const slot of slots) {
      const value = ctorArgs[slot.paramIndex];
      if (value === undefined) {
        throw new Error(`Missing constructor arg for slot paramIndex=${slot.paramIndex}`);
      }
      const encoded =
        typeof value === 'bigint' ? encodeMinimalScriptNumber(value) : encodeMinimalPushData(value);
      const hexOffset = slot.byteOffset * 2;
      script = script.slice(0, hexOffset) + encoded + script.slice(hexOffset + 2);
    }

    this._cachedCodePartHex = script;
    return script;
  }

  /** Bare Rúnar locking script (without leading 1Color prefix): `<code> 6a <supply:8LE> <lastHeight:8LE>`. */
  getBareLockingScriptHex(supply: bigint = this.supply, lastHeight: bigint = this.lastHeight): string {
    return `${this.getCodePartHex()}6a${encodeNum2BinLE(supply, 8)}${encodeNum2BinLE(lastHeight, 8)}`;
  }

  /** Full on-chain minter locking script (with leading 1Color prefix). */
  getMinterScriptHex(supply: bigint = this.supply, lastHeight: bigint = this.lastHeight): string {
    return `${LockLikeMint1ColorParallelRunar.tokenPrefix(this.id, supply)}${this.getBareLockingScriptHex(supply, lastHeight)}`;
  }

  /** Locking script for a minter holding `supply` of `id` (parity with sCrypt static method). */
  static minterScriptHex(instance: LockLikeMint1ColorParallelRunar, supply: bigint): string {
    instance.supply = supply;
    return instance.getMinterScriptHex(supply, instance.lastHeight);
  }

  /** `txid_vout` (display order) -> 36-byte outpoint in 1Color wire order (internal txid || uint32 LE vout). */
  static tokenIdToWire(tokenId: string): string {
    const m = /^([0-9a-f]{64})[._](\d+)$/i.exec(tokenId.trim());
    if (!m) throw new Error(`invalid token id ${tokenId}`);
    const txidInternal = (m[1].toLowerCase().match(/../g) ?? []).reverse().join('');
    const vout = Number(m[2]);
    if (!Number.isInteger(vout) || vout < 0 || vout > 0xffffffff) {
      throw new Error(`invalid token vout ${m[2]}`);
    }
    const b0 = (vout & 0xff).toString(16).padStart(2, '0');
    const b1 = ((vout >>> 8) & 0xff).toString(16).padStart(2, '0');
    const b2 = ((vout >>> 16) & 0xff).toString(16).padStart(2, '0');
    const b3 = ((vout >>> 24) & 0xff).toString(16).padStart(2, '0');
    return `${txidInternal}${b0}${b1}${b2}${b3}`;
  }

  /** Hex length of a leading 1Color (BRC-162) prefix, or 0 when the script has none. */
  static prefixHexLength(scriptHex: string): number {
    const hex = scriptHex.toLowerCase();
    if (!hex.startsWith(BSV21_TAG_HEX)) return 0;
    let at = 12;
    const idPush = parseInt(hex.slice(at, at + 2), 16);
    if (Number.isNaN(idPush)) return 0;
    at += idPush === 0 ? 2 : 2 + idPush * 2;
    if (hex.slice(at, at + 2) !== '6d') return 0;
    at += 2;
    const amtOp = parseInt(hex.slice(at, at + 2), 16);
    if (Number.isNaN(amtOp)) return 0;
    at += amtOp >= 0x51 && amtOp <= 0x60 ? 2 : 2 + amtOp * 2;
    const payloadOp = parseInt(hex.slice(at, at + 2), 16);
    if (Number.isNaN(payloadOp)) return 0;
    if (payloadOp === 0) at += 2;
    else if (payloadOp <= 0x4b) at += 2 + payloadOp * 2;
    else if (payloadOp === 0x4c) at += 4 + parseInt(hex.slice(at + 2, at + 4), 16) * 2;
    else return 0;
    return hex.slice(at, at + 2) === '6d' ? at + 2 : 0;
  }

  /** 1Color (BRC-162) value prefix: `<"BSV21"> <id> OP_2DROP <amount> OP_0 OP_2DROP`. */
  static tokenPrefix(idHex: string, amount: bigint): string {
    const cleanId = assertEvenHex(idHex, 'id');
    return `${BSV21_TAG_HEX}${LockLikeMint1ColorParallelRunar.pushData(cleanId)}6d${LockLikeMint1ColorParallelRunar.pushAmount(amount)}006d`;
  }

  /** Minimal Bitcoin Script number push: OP_1..OP_16, else minimal LE data push. */
  static pushAmount(amount: bigint): string {
    if (amount <= BigInt(0)) throw new Error('1Color value amount must be positive');
    if (amount <= BigInt(16)) {
      return (0x50 + Number(amount)).toString(16).padStart(2, '0');
    }
    return encodeMinimalScriptNumber(amount);
  }

  /** Direct 1-byte length-prefixed push (0..75 bytes). */
  static pushData(dataHex: string): string {
    const clean = assertEvenHex(dataHex, 'data');
    const byteLen = clean.length / 2;
    if (byteLen > 75) {
      throw new Error(`pushData supports at most 75 bytes, got ${byteLen}`);
    }
    return `${byteLen.toString(16).padStart(2, '0')}${clean}`;
  }

  static firstBranchSupply(remainingSupply: bigint): bigint {
    return (remainingSupply + BigInt(1)) / BigInt(2);
  }

  /** Build a standard 25-byte P2PKH locking script hex. */
  static buildP2PKHScript(pkhHex: string): string {
    const cleanPkh = assertPkhHex(pkhHex, 'pkh');
    return `76a914${cleanPkh}88ac`;
  }

  /** Build a serialized transaction output: `satoshis(8LE) + varint(len) + script`. */
  static buildOutput(scriptHex: string, satoshis: bigint): string {
    const cleanScript = assertEvenHex(scriptHex, 'script');
    if (satoshis < BigInt(0)) throw new Error('satoshis must be non-negative');
    const amountHex = encodeNum2BinLE(satoshis, 8);
    const varintHex = encodeCompactSize(cleanScript.length / 2);
    return `${amountHex}${varintHex}${cleanScript}`;
  }

  /** Build a serialized P2PKH transaction output. */
  static buildP2PKHOutput(pkhHex: string, satoshis: bigint): string {
    return LockLikeMint1ColorParallelRunar.buildOutput(
      LockLikeMint1ColorParallelRunar.buildP2PKHScript(pkhHex),
      satoshis,
    );
  }

  /** Build a serialized 1-sat 1Color reward output (exact byte parity with sCrypt). */
  static buildRewardOutput(rewardPkhHex: string, idHex: string, amount: bigint): string {
    const scriptHex = `${LockLikeMint1ColorParallelRunar.tokenPrefix(idHex, amount)}${LockLikeMint1ColorParallelRunar.buildP2PKHScript(rewardPkhHex)}`;
    return LockLikeMint1ColorParallelRunar.buildOutput(scriptHex, BigInt(1));
  }

  /** Build a serialized 0-sat BSocial MAP like output (exact byte parity with sCrypt). */
  static buildBsocialLikeOutput(appNameHex: string, likedTxidHex: string): string {
    const payload =
      MAP_LIKE_PART1_HEX +
      LockLikeMint1ColorParallelRunar.pushData(appNameHex) +
      MAP_LIKE_PART2_HEX +
      LockLikeMint1ColorParallelRunar.pushData(likedTxidHex);
    return LockLikeMint1ColorParallelRunar.buildOutput(payload, BigInt(0));
  }

  /** Build a serialized canonical OP_PUSH_TX lockup output (exact byte parity with sCrypt). */
  static buildLockupOutput(lockPkhHex: string, lockAmount: bigint, lockUntil: bigint): string {
    const cleanLockPkh = assertPkhHex(lockPkhHex, 'lockPkh');
    if (lockUntil < BigInt(0) || lockUntil > MAX_LOCK_UNTIL_HEIGHT) {
      throw new Error(`lockUntil ${lockUntil} out of 3-byte script int range`);
    }
    const lockScript =
      LOCK_SCRIPT_PREFIX +
      cleanLockPkh +
      '03' +
      encodeNum2BinLE(lockUntil, 3) +
      LOCK_SCRIPT_SUFFIX;
    return LockLikeMint1ColorParallelRunar.buildOutput(lockScript, lockAmount);
  }

  /**
   * Verify whether a full locking script hex (with 1Color prefix) is an instance of
   * the compiled `LockLikeMint1ColorParallelRunar` artifact.
   */
  static matchesScript(scriptHex: string): boolean {
    try {
      const hex = assertEvenHex(scriptHex, 'script');
      const cut = LockLikeMint1ColorParallelRunar.prefixHexLength(hex);
      if (cut === 0) return false;
      const bare = hex.slice(cut);
      const opReturnPos = findOpReturnHexOffset(bare);
      if (opReturnPos === -1) return false;
      const codeHex = bare.slice(0, opReturnPos);
      const stateHex = bare.slice(opReturnPos + 2);
      if (stateHex.length !== 32) return false; // 16 bytes: supply(8) + lastHeight(8)

      const artifact = LockLikeMint1ColorParallelRunar._artifact;
      const template = artifact.script.toLowerCase();
      const slots = [...(artifact.constructorSlots ?? [])].sort((a, b) => a.byteOffset - b.byteOffset);

      let templatePos = 0;
      let codePos = 0;
      const firstElemByParam = new Map<number, string>();

      for (const slot of slots) {
        const slotHexOffset = slot.byteOffset * 2;
        const segLen = slotHexOffset - templatePos;
        if (codePos + segLen > codeHex.length) return false;
        if (codeHex.slice(codePos, codePos + segLen) !== template.slice(templatePos, slotHexOffset)) {
          return false;
        }
        templatePos = slotHexOffset + 2;
        const elemOffset = codePos + segLen;
        const elem = readScriptElement(codeHex, elemOffset);
        if (!isPushOpcode(elem.opcode)) return false;
        const elemHex = codeHex.slice(elemOffset, elemOffset + elem.totalHexChars);
        const prev = firstElemByParam.get(slot.paramIndex);
        if (prev !== undefined && prev !== elemHex) return false;
        firstElemByParam.set(slot.paramIndex, elemHex);
        codePos = elemOffset + elem.totalHexChars;
      }

      return (
        codeHex.length - codePos === template.length - templatePos &&
        codeHex.slice(codePos) === template.slice(templatePos)
      );
    } catch {
      return false;
    }
  }

  /** Rebuild a `LockLikeMint1ColorParallelRunar` instance from one of its on-chain UTXOs. */
  static fromMinterUtxo(utxo: MinterUtxo): LockLikeMint1ColorParallelRunar {
    if (utxo.satoshis !== 1) {
      throw new Error('minter UTXO must hold 1 sat');
    }
    const hex = assertEvenHex(utxo.script, 'utxo.script');
    const cut = LockLikeMint1ColorParallelRunar.prefixHexLength(hex);
    if (cut === 0) {
      throw new Error('UTXO carries no 1Color prefix');
    }
    if (!LockLikeMint1ColorParallelRunar.matchesScript(hex)) {
      throw new Error('UTXO locking script does not match LockLikeMint1ColorParallelRunar artifact');
    }

    const bare = hex.slice(cut);
    const opReturnPos = findOpReturnHexOffset(bare);
    if (opReturnPos === -1) {
      throw new Error('minter script missing OP_RETURN state separator');
    }
    const codeHex = bare.slice(0, opReturnPos);
    const stateHex = bare.slice(opReturnPos + 2);
    if (stateHex.length !== 32) {
      throw new Error(`expected 16-byte state tail, got ${stateHex.length / 2} bytes`);
    }

    const supply = decodeNum2BinLE(stateHex.slice(0, 16));
    const lastHeight = decodeNum2BinLE(stateHex.slice(16, 32));

    const artifact = LockLikeMint1ColorParallelRunar._artifact;
    const slots = [...(artifact.constructorSlots ?? [])].sort((a, b) => a.byteOffset - b.byteOffset);
    const ctorValues: Record<string, bigint | string> = {};
    const assigned = new Set<number>();
    let cumulativeShift = 0;

    for (const slot of slots) {
      const adjustedHexOffset = (slot.byteOffset + cumulativeShift) * 2;
      const elem = readScriptElement(codeHex, adjustedHexOffset);
      cumulativeShift += elem.totalHexChars / 2 - 1;
      if (assigned.has(slot.paramIndex)) continue;
      assigned.add(slot.paramIndex);
      const param = artifact.abi.constructor.params[slot.paramIndex];
      if (!param) continue;
      ctorValues[param.name] = decodeConstructorElement(elem.opcode, elem.dataHex, param.type);
    }

    const id = ctorValues.id as string;
    const expectedPrefix = LockLikeMint1ColorParallelRunar.tokenPrefix(id, supply);
    if (hex.slice(0, cut) !== expectedPrefix) {
      throw new Error('minter 1Color prefix does not match embedded token id and supply state');
    }

    const instance = new LockLikeMint1ColorParallelRunar(
      id,
      supply,
      ctorValues.sats as bigint,
      ctorValues.blocks as bigint,
      ctorValues.lim as bigint,
      ctorValues.splitThreshold as bigint,
      lastHeight,
      ctorValues.platformFeeOutput as string,
      ctorValues.creatorFeeSats as bigint,
    );
    instance._cachedCodePartHex = codeHex;
    instance.from = utxo;
    return instance;
  }

  /**
   * Compute the BIP-143 sighash preimage hex for spending a Rúnar minter UTXO
   * under `SIGHASH_ALL | SIGHASH_ANYONECANPAY | SIGHASH_FORKID` (0xc1).
   *
   * Because the compiled Rúnar contract begins with `OP_NOP OP_CODESEPARATOR` (`61ab`)
   * immediately after the 1Color prefix, BIP-143 `scriptCode` is everything strictly
   * after `61ab`.
   */
  static computePreimageHex(
    tx: Transaction,
    inputIndex: number,
    fullLockingScriptHex: string,
    satoshis = 1,
  ): string {
    const hex = assertEvenHex(fullLockingScriptHex, 'lockingScriptHex');
    const cut = LockLikeMint1ColorParallelRunar.prefixHexLength(hex);
    if (cut === 0) throw new Error('minter locking script missing 1Color prefix');
    const bare = hex.slice(cut);
    if (!bare.startsWith('61ab')) {
      throw new Error('Rúnar minter bare script must start with OP_NOP OP_CODESEPARATOR (61ab)');
    }
    const scriptCodeHex = bare.slice(4);
    const input = tx.inputs[inputIndex];
    if (!input) throw new Error(`Missing transaction input at index ${inputIndex}`);
    const sourceTXID = input.sourceTXID ?? input.sourceTransaction?.id('hex');
    if (!sourceTXID) throw new Error(`Missing sourceTXID on input ${inputIndex}`);

    const otherInputs = tx.inputs
      .filter((_, i) => i !== inputIndex)
      .map((inp) => ({
        sourceTXID: inp.sourceTXID ?? inp.sourceTransaction?.id('hex') ?? '',
        sourceOutputIndex: inp.sourceOutputIndex,
        sequence: inp.sequence ?? 0xffffffff,
      }));

    const preimageBytes = TransactionSignature.format({
      sourceTXID,
      sourceOutputIndex: input.sourceOutputIndex,
      sourceSatoshis: satoshis,
      transactionVersion: tx.version,
      otherInputs: otherInputs as Parameters<typeof TransactionSignature.format>[0]['otherInputs'],
      outputs: tx.outputs.map((out) => ({
        satoshis: out.satoshis ?? 0,
        lockingScript: out.lockingScript,
      })) as unknown as Parameters<typeof TransactionSignature.format>[0]['outputs'],
      inputIndex,
      subscript: Script.fromHex(scriptCodeHex) as unknown as Parameters<
        typeof TransactionSignature.format
      >[0]['subscript'],
      inputSequence: input.sequence ?? 0xffffffff,
      lockTime: tx.lockTime,
      scope: SIGHASH_ANYONECANPAY_ALL,
    });

    return Utils.toHex(preimageBytes);
  }

  /**
   * Build the direct unlocking script for `LockLikeMint1ColorParallelRunar.mint` (method index 0).
   *
   * Stack push order (matching Rúnar ABI):
   *   `_codePart`, `lockPkh`, `rewardPkh`, `creatorPkh`, `lockAmount`,
   *   `likedTxid`, `appName`, `_changePKH`, `_changeAmount`, `txPreimage`, `OP_0`
   */
  static buildDirectMintUnlockingScript(params: DirectRunarMintUnlockParams): UnlockingScript {
    const inputIndex = params.inputIndex ?? 0;
    const satoshis = params.satoshis ?? 1;
    const hex = assertEvenHex(params.lockingScriptHex, 'lockingScriptHex');
    const cut = LockLikeMint1ColorParallelRunar.prefixHexLength(hex);
    if (cut === 0) throw new Error('minter locking script missing 1Color prefix');
    const bare = hex.slice(cut);
    const opReturnPos = findOpReturnHexOffset(bare);
    if (opReturnPos === -1) throw new Error('minter bare script missing OP_RETURN separator');
    const codePartHex = bare.slice(0, opReturnPos);

    const changePkhHex = params.changePkhHex
      ? assertPkhHex(params.changePkhHex, 'changePkhHex')
      : ZERO_PKH_HEX;

    const preimageHex = LockLikeMint1ColorParallelRunar.computePreimageHex(
      params.tx,
      inputIndex,
      hex,
      satoshis,
    );

    const unlockHex =
      encodeMinimalPushData(codePartHex) +
      encodeMinimalPushData(assertPkhHex(params.lockPkhHex, 'lockPkhHex')) +
      encodeMinimalPushData(assertPkhHex(params.rewardPkhHex, 'rewardPkhHex')) +
      encodeMinimalPushData(assertPkhHex(params.creatorPkhHex, 'creatorPkhHex')) +
      encodeMinimalScriptNumber(params.lockAmount) +
      encodeMinimalPushData(assertEvenHex(params.likedTxidHex, 'likedTxidHex')) +
      encodeMinimalPushData(assertEvenHex(params.appNameHex, 'appNameHex')) +
      encodeMinimalPushData(changePkhHex) +
      encodeMinimalScriptNumber(params.changeAmount) +
      encodeMinimalPushData(preimageHex) +
      encodeMinimalScriptNumber(BigInt(0)); // method index 0 = mint

    return UnlockingScript.fromHex(unlockHex);
  }

  /**
   * Build the direct unlocking script for `LockLikeMint1ColorParallelRunar.refresh` (method index 1).
   *
   * Stack push order (matching Rúnar ABI):
   *   `_codePart`, `_changePKH`, `_changeAmount`, `txPreimage`, `OP_1`
   */
  static buildDirectRefreshUnlockingScript(params: DirectRunarRefreshUnlockParams): UnlockingScript {
    const inputIndex = params.inputIndex ?? 0;
    const satoshis = params.satoshis ?? 1;
    const hex = assertEvenHex(params.lockingScriptHex, 'lockingScriptHex');
    const cut = LockLikeMint1ColorParallelRunar.prefixHexLength(hex);
    if (cut === 0) throw new Error('minter locking script missing 1Color prefix');
    const bare = hex.slice(cut);
    const opReturnPos = findOpReturnHexOffset(bare);
    if (opReturnPos === -1) throw new Error('minter bare script missing OP_RETURN separator');
    const codePartHex = bare.slice(0, opReturnPos);

    const changePkhHex = params.changePkhHex
      ? assertPkhHex(params.changePkhHex, 'changePkhHex')
      : ZERO_PKH_HEX;

    const preimageHex = LockLikeMint1ColorParallelRunar.computePreimageHex(
      params.tx,
      inputIndex,
      hex,
      satoshis,
    );

    const unlockHex =
      encodeMinimalPushData(codePartHex) +
      encodeMinimalPushData(changePkhHex) +
      encodeMinimalScriptNumber(params.changeAmount) +
      encodeMinimalPushData(preimageHex) +
      encodeMinimalScriptNumber(BigInt(1)); // method index 1 = refresh

    return UnlockingScript.fromHex(unlockHex);
  }

  /**
   * Off-chain `@bsv/sdk` tx builder for the parallel `mint` method.
   *
   * Mirrors the exact output order enforced on-chain:
   * successor minter A, successor minter B, lockup, like, reward,
   * platformFee, creatorFee (caller appends change output last when change > 0).
   */
  static buildTxForMint(
    current: LockLikeMint1ColorParallelRunar,
    options: RunarMethodCallOptions,
    lockPkhHex: string,
    rewardPkhHex: string,
    creatorPkhHex: string,
    lockAmount: bigint,
    likedTxidHex: string,
    appNameHex: string,
  ): RunarBuiltMintTx {
    if (!current.from) {
      throw new Error('current minter instance must carry a `from` UTXO');
    }
    const reward = current.calculateReward(lockAmount);
    const remainingSupply = current.supply - reward;

    let firstSupply = BigInt(0);
    let secondSupply = BigInt(0);
    if (remainingSupply > BigInt(0)) {
      firstSupply = remainingSupply;
      if (remainingSupply >= current.splitThreshold) {
        firstSupply = LockLikeMint1ColorParallelRunar.firstBranchSupply(remainingSupply);
        secondSupply = remainingSupply - firstSupply;
      }
    }

    const tx = new Transaction();
    tx.lockTime = Number(options.lockTime);
    tx.addInput({
      sourceTXID: current.from.txId,
      sourceOutputIndex: current.from.outputIndex,
      sequence: options.sequence,
      unlockingScript: new UnlockingScript(),
    });

    const successorSupplies: bigint[] = [];
    for (const branchSupply of [firstSupply, secondSupply]) {
      if (branchSupply <= BigInt(0)) continue;
      successorSupplies.push(branchSupply);
      const next = current.next();
      next.lastHeight = BigInt(options.lockTime);
      tx.addOutput({
        lockingScript: LockingScript.fromHex(
          LockLikeMint1ColorParallelRunar.minterScriptHex(next, branchSupply),
        ),
        satoshis: 1,
      });
    }

    const lockUntil = BigInt(options.lockTime) + current.blocks;
    const fixedOutputs = [
      LockLikeMint1ColorParallelRunar.buildLockupOutput(lockPkhHex, lockAmount, lockUntil),
      LockLikeMint1ColorParallelRunar.buildBsocialLikeOutput(appNameHex, likedTxidHex),
      LockLikeMint1ColorParallelRunar.buildRewardOutput(rewardPkhHex, current.id, reward),
      current.platformFeeOutput,
      LockLikeMint1ColorParallelRunar.buildP2PKHOutput(creatorPkhHex, current.creatorFeeSats),
    ];

    for (const rawOut of fixedOutputs) {
      const { satoshis, scriptHex } = parseSerializedOutput(rawOut);
      tx.addOutput({
        lockingScript: LockingScript.fromHex(scriptHex),
        satoshis,
      });
    }

    return { tx, atInputIndex: 0, successorSupplies };
  }

  /**
   * Off-chain `@bsv/sdk` tx builder for the permissionless `refresh` method.
   *
   * Mirrors the exact output order enforced on-chain:
   * refreshed minter (same supply, updated `lastHeight`) (caller appends change output last when change > 0).
   */
  static buildTxForRefresh(
    current: LockLikeMint1ColorParallelRunar,
    options: RunarMethodCallOptions,
  ): RunarBuiltRefreshTx {
    if (!current.from) {
      throw new Error('current minter instance must carry a `from` UTXO');
    }

    const tx = new Transaction();
    tx.lockTime = Number(options.lockTime);
    tx.addInput({
      sourceTXID: current.from.txId,
      sourceOutputIndex: current.from.outputIndex,
      sequence: options.sequence,
      unlockingScript: new UnlockingScript(),
    });

    const next = current.next();
    next.lastHeight = BigInt(options.lockTime);
    tx.addOutput({
      lockingScript: LockingScript.fromHex(
        LockLikeMint1ColorParallelRunar.minterScriptHex(next, current.supply),
      ),
      satoshis: 1,
    });

    return { tx, atInputIndex: 0 };
  }
}
