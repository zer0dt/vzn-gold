import { P2PKH } from '@bsv/sdk';
import { listBrc100BasketOutputs, parseOutpoint } from '@/app/lib/brc100/baskets';
import { BRC100_FUNDING_BASKET } from '@/app/lib/brc100/constants';

const P2PKH_SIGSCRIPT_SIZE = 1 + 73 + 1 + 33;
// Estimated miner fee rate. Expressed in satoshis per kilobyte for historical reasons.
// 500 sat/kB equals 0.5 sat/byte, which meets common relay minimums on most BSV nodes.
const FEE_PER_KB = 500;

export const P2PKH_INPUT_SIZE = 36 + 1 + P2PKH_SIGSCRIPT_SIZE + 4;
export const FEE_FACTOR = FEE_PER_KB / 1000; // 0.5 sat/byte

const toOutpointKey = (txid: string, vout: number): string => `${txid}:${vout}`;

export type NormalizedUtxo = {
  satoshis: number;
  txid: string;
  vout: number;
  confirmed: boolean;
  height: number | null;
  confirmations: number | null;
};

export type PaymentUtxo = {
  txId: string;
  outputIndex: number;
  script: string;
  satoshis: number;
  confirmed?: boolean;
  height?: number | null;
  confirmations?: number | null;
};

export const fetchAvailablePaymentUTXOs = async (address: string): Promise<NormalizedUtxo[]> => {
  if (!address) {
    console.error('fetchAvailablePaymentUTXOs called without a valid address.');
    throw new Error('Cannot fetch UTXOs without a valid address.');
  }

  const listing = await listBrc100BasketOutputs(BRC100_FUNDING_BASKET);
  const utxos: NormalizedUtxo[] = [];

  for (const output of listing.spendableOutputs) {
    const parsed = parseOutpoint(output.outpoint);
    const satoshis = typeof output.satoshis === 'number' ? output.satoshis : 0;
    if (!parsed || satoshis <= 0) continue;
    utxos.push({
      txid: parsed.txid,
      vout: parsed.vout,
      satoshis,
      confirmed: true,
      height: null,
      confirmations: null,
    });
  }

  console.log(
    `[wallet-payment] Loaded ${utxos.length} spendable funding UTXO(s) from basket "${BRC100_FUNDING_BASKET}"`
  );

  return utxos;
};

export const selectPaymentUTXOs = (
  address: string,
  amount: number,
  availableUtxos: NormalizedUtxo[],
  excludedOutpointKeys: string[] = []
): PaymentUtxo[] => {
  const excluded = new Set(excludedOutpointKeys);
  const utxos = availableUtxos
    .filter((utxo) => !excluded.has(toOutpointKey(utxo.txid, utxo.vout)))
    .sort((a, b) => {
      if (a.confirmed !== b.confirmed) return a.confirmed ? -1 : 1;
      return b.satoshis - a.satoshis;
    });
  const confirmedCount = utxos.filter((utxo) => utxo.confirmed).length;
  console.log(
    `[wallet-payment] Available funding UTXOs after exclusions: ${utxos.length} (${confirmedCount} confirmed, ${utxos.length - confirmedCount} unconfirmed)`
  );
  const scriptHex = new P2PKH().lock(address).toHex();
  const toOutput = (u: NormalizedUtxo): PaymentUtxo => ({
    script: scriptHex,
    satoshis: u.satoshis,
    txId: u.txid,
    outputIndex: u.vout,
    confirmed: u.confirmed,
    height: u.height,
    confirmations: u.confirmations,
  });

  if (amount === 0) {
    return utxos.filter((u) => u.satoshis > 1).map(toOutput);
  }

  const minSingle = amount;
  // Prefer the smallest UTXO that still covers `amount` (avoids spending a huge coin when
  // several smaller outputs — e.g. mint funding packs — would suffice).
  // Exact match is allowed: mint packs are sized to lock + headroom with no +2 pad.
  // Among equal-sized smallest packs, pick randomly to reduce cross-tab / cross-device collisions.
  const pickRandomSmallest = (candidates: NormalizedUtxo[]): NormalizedUtxo | undefined => {
    if (candidates.length === 0) return undefined;
    let minSats = Infinity;
    for (const c of candidates) {
      if (c.satoshis < minSats) minSats = c.satoshis;
    }
    const tied = candidates.filter((c) => c.satoshis === minSats);
    return tied[Math.floor(Math.random() * tied.length)];
  };

  const singleCoverCandidates = utxos.filter((u) => u.satoshis > 1 && u.satoshis >= minSingle);
  const smallestConfirmedCover = pickRandomSmallest(
    singleCoverCandidates.filter((u) => u.confirmed)
  );
  const smallestCover = smallestConfirmedCover ?? pickRandomSmallest(singleCoverCandidates);
  if (smallestCover) {
    console.log('[wallet-payment] Selected single funding UTXO', {
      txid: smallestCover.txid,
      vout: smallestCover.vout,
      satoshis: smallestCover.satoshis,
      confirmed: smallestCover.confirmed,
      height: smallestCover.height,
      confirmations: smallestCover.confirmations,
    });
    return [toOutput(smallestCover)];
  }

  let runningTotal = 0;
  const selected: typeof utxos = [];
  for (const u of utxos) {
    if (u.satoshis <= 1) continue;
    selected.push(u);
    runningTotal += u.satoshis;
    if (runningTotal >= amount) {
      console.log('[wallet-payment] Selected multiple funding UTXOs', {
        count: selected.length,
        totalSatoshis: runningTotal,
        confirmedCount: selected.filter((utxo) => utxo.confirmed).length,
        selected: selected.map((utxo) => ({
          txid: utxo.txid,
          vout: utxo.vout,
          satoshis: utxo.satoshis,
          confirmed: utxo.confirmed,
          height: utxo.height,
          confirmations: utxo.confirmations,
        })),
      });
      return selected.map(toOutput);
    }
  }
  return [];
};

export const getPaymentUTXOs = async (
  address: string,
  amount: number,
  excludedOutpointKeys: string[] = []
): Promise<PaymentUtxo[]> => {
  const availableUtxos = await fetchAvailablePaymentUTXOs(address);
  return selectPaymentUTXOs(address, amount, availableUtxos, excludedOutpointKeys);
};

export const getWalletBalance = async (address: string): Promise<number> => {
  if (!address) {
    console.error('getWalletBalance called without a valid address. Returning 0.');
    return 0;
  }
  try {
    console.log(`Fetching UTXOs via btUTXOs for balance of address: ${address}`);
    const utxos = await fetchAvailablePaymentUTXOs(address);
    const balance = utxos.reduce((acc, curr) => acc + (curr?.satoshis || 0), 0);
    console.log(`Calculated balance for ${address}: ${balance}`);
    return balance;
  } catch (error) {
    console.error(`Error calculating balance for ${address}:`, error);
    return 0;
  }
};
