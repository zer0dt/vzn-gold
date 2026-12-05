/**
 * Extra sats funding inputs must cover beyond (lock + service fee).
 * Pays miner fee for ~22–29 KB BRC-162 mint txs at 150 sat/KB (~3.2–4.3k sats)
 * plus dust, fee-rate margin, and ARC relay floor; unused sats return as change.
 * Keep in sync with mint selection in lockActions / mint-prefetch.
 */
export const MINT_FUNDING_INPUT_HEADROOM_SATS = 10_000;

export const MAX_MINT_FUNDING_SPLIT_COUNT = 100;

/**
 * Extracts the satoshi amount (little-endian uint64) from a serialized Bitcoin
 * transaction output hex string such as a minter contract's `feeOutput`.
 */
export function parseFeeOutputSatoshis(feeOutputHex: string | null | undefined): number {
  if (typeof feeOutputHex !== 'string') {
    return 0;
  }
  const trimmed = feeOutputHex.trim();
  if (trimmed.length < 16 || !/^[0-9a-f]+$/i.test(trimmed)) {
    return 0;
  }
  let value = BigInt(0);
  for (let i = 0; i < 8; i += 1) {
    const byte = parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    value |= BigInt(byte) << BigInt(i * 8);
  }
  const asNumber = Number(value);
  return Number.isSafeInteger(asNumber) && asNumber >= 0 ? asNumber : 0;
}

/** Matches wallet-payment fee model (500 sat/kB ≈ 0.5 sat/byte) for UI estimates. */
const P2PKH_INPUT_SIZE = 36 + 1 + (1 + 73 + 1 + 33) + 4;
const P2PKH_OUTPUT_SIZE = 34;
const TX_OVERHEAD_SIZE = 10;
const FEE_FACTOR = 0.5;

/** Satoshis per mint-ready payment UTXO the wallet should prefer. */
export function mintFundingOutputSatoshis(
  contractSats: number,
  serviceFeeSats = 0
): number {
  if (!Number.isFinite(contractSats) || contractSats <= 0) {
    throw new Error('Invalid contract lock amount');
  }
  const normalizedServiceFeeSats =
    Number.isFinite(serviceFeeSats) && serviceFeeSats > 0
      ? Math.trunc(serviceFeeSats)
      : 0;
  return (
    Math.trunc(contractSats) +
    normalizedServiceFeeSats +
    MINT_FUNDING_INPUT_HEADROOM_SATS
  );
}

export function estimateMintFundingSplitFeeSats(
  inputCount: number,
  outputCount: number
): number {
  const size =
    TX_OVERHEAD_SIZE +
    inputCount * P2PKH_INPUT_SIZE +
    outputCount * P2PKH_OUTPUT_SIZE;
  return Math.ceil(size * FEE_FACTOR) + 1;
}

export function maxMintFundingSplitCount(
  balanceSats: number,
  outputSatoshis: number,
  assumedInputCount = 1
): number {
  if (balanceSats <= 0 || outputSatoshis <= 0) {
    return 0;
  }
  for (let count = MAX_MINT_FUNDING_SPLIT_COUNT; count >= 1; count -= 1) {
    const fee = estimateMintFundingSplitFeeSats(assumedInputCount, count + 1);
    if (balanceSats >= outputSatoshis * count + fee) {
      return count;
    }
  }
  return 0;
}
