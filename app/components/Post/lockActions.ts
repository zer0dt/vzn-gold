import { LockingScript, P2PKH, type Transaction, UnlockingScript } from '@bsv/sdk';
import {
  LockLikeMint1ColorParallelRunar,
  utf8ToHex,
} from '@/src/contracts/LockLikeMint1ColorParallelRunar';
import type { FundingInputPrevout } from '@/app/lib/brc100/funding';
import type { Post as PostType } from '@/types';
import {
  areAllRecentLocalLikesPresent,
  patchLockSummariesAcrossPostCaches,
  syncLikeAcrossPostCaches,
  type HydratedPost,
} from '@/app/lib/posts';
import { debugLog } from '@/app/lib/debug-log';
import { buildDirectMintUnlockingScript } from '@/app/lib/direct-mint-unlock';
import { pkhHexFromAddress } from '@/app/lib/brc100/mint';
import { signBrc100FundingInputs } from '@/app/lib/brc100/funding';
import {
  clearFundingPrefetch,
  clearLockMintPrefetch,
  ensureLlmArtifactPrefetch,
  getPrefetchedFundingState,
  reprimeLockMintPrefetch,
  reprimeOverlayMinterPrefetch,
  startOverlayMinterBeefPrefetch,
  takePrefetchedOverlayMinter,
} from '@/app/lib/mint-prefetch';
import {
  MINT_FUNDING_INPUT_HEADROOM_SATS,
  mintFundingOutputSatoshis,
  parseFeeOutputSatoshis,
} from '@/app/lib/mint-funding';
import { applyOptimisticNetworkStatsDelta } from '@/app/lib/network-stats-client';
import { pollMinterHeadNow } from '@/app/hooks/useMinterStream';
import { resolvePostCreatorAddress } from './postUtils';

type ToastFunction = typeof import('@/app/hooks/use-toast').toast;

/** Same baseline as mint broadcast path. If ARC returns fee-too-low, raise temporarily. */
const MINT_TX_FEE_PER_KB = 150;

/** Monotonic per-post sequence counter so earlier post-mint readbacks cannot overwrite later mints. */
const postReadbackSeq = new Map<string, number>();

type OverlayMinterResponse = {
  txid: string;
  rawtx: string;
  outputIndex: number;
  satoshis: number;
  script: string;
  supply?: string;
  overlayAmount?: string;
  candidateCount?: number;
  timings?: Record<string, unknown>;
};

type PaymentUtxo = {
  txId: string;
  outputIndex: number;
  satoshis: number;
  script: string;
  confirmed?: boolean;
  height?: number | null;
  confirmations?: number | null;
};

type PreparedFundingParent = {
  txid: string;
  rawtx: string;
  merklePathHex: string | null;
};

type FundingParentPrefetchResponse = {
  parents: PreparedFundingParent[];
  skipped?: Array<{ txid: string; reason: string }>;
  elapsedMs?: number;
};

type AvailablePaymentUtxo = {
  satoshis: number;
  txid: string;
  vout: number;
  confirmed: boolean;
  height: number | null;
  confirmations: number | null;
};

type FundingUtxoPrefetchResult =
  | { utxos: AvailablePaymentUtxo[]; error?: never }
  | { utxos?: never; error: unknown };

type PendingMintFundingReservation = {
  key: string;
  reservedAt: number;
};

const PENDING_MINT_FUNDING_UTXOS_KEY = 'pendingMintFundingOutpoints';
const PENDING_MINT_CONTRACT_UTXOS_KEY = 'pendingMintContractOutpoints';
const PENDING_MINT_FUNDING_TTL_MS = 2 * 60 * 1000;

function toFundingOutpointKey(txId: string, outputIndex: number): string {
  return `${txId}:${outputIndex}`;
}

function readPendingMintFundingReservations(): PendingMintFundingReservation[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.sessionStorage.getItem(PENDING_MINT_FUNDING_UTXOS_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as PendingMintFundingReservation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingMintFundingReservations(reservations: PendingMintFundingReservation[]): void {
  if (typeof window === 'undefined') {
    return;
  }

  if (reservations.length === 0) {
    window.sessionStorage.removeItem(PENDING_MINT_FUNDING_UTXOS_KEY);
    return;
  }

  window.sessionStorage.setItem(PENDING_MINT_FUNDING_UTXOS_KEY, JSON.stringify(reservations));
}

function prunePendingMintFundingReservations(): PendingMintFundingReservation[] {
  const now = Date.now();
  const reservations = readPendingMintFundingReservations().filter((reservation) => {
    return now - reservation.reservedAt < PENDING_MINT_FUNDING_TTL_MS;
  });

  writePendingMintFundingReservations(reservations);
  return reservations;
}

function getPendingMintFundingOutpointKeys(): string[] {
  return prunePendingMintFundingReservations().map((reservation) => reservation.key);
}

function notifyPendingMintFundingChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('vzn-pending-funding-change'));
  }
}

function reservePendingMintFundingOutpointKeys(keys: string[]): void {
  if (keys.length === 0) {
    return;
  }

  const now = Date.now();
  const reservations = prunePendingMintFundingReservations();
  const merged = new Map(reservations.map((reservation) => [reservation.key, reservation]));

  keys.forEach((key) => {
    merged.set(key, { key, reservedAt: now });
  });

  writePendingMintFundingReservations(Array.from(merged.values()));
  notifyPendingMintFundingChanged();
}

function releasePendingMintFundingOutpointKeys(keys: string[]): void {
  if (keys.length === 0) {
    return;
  }

  const keySet = new Set(keys);
  const reservations = prunePendingMintFundingReservations().filter((reservation) => {
    return !keySet.has(reservation.key);
  });

  writePendingMintFundingReservations(reservations);
  notifyPendingMintFundingChanged();
}

function readPendingMintContractReservations(): PendingMintFundingReservation[] {
  if (typeof window === 'undefined') {
    return [];
  }

  try {
    const raw = window.sessionStorage.getItem(PENDING_MINT_CONTRACT_UTXOS_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw) as PendingMintFundingReservation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingMintContractReservations(reservations: PendingMintFundingReservation[]): void {
  if (typeof window === 'undefined') {
    return;
  }

  if (reservations.length === 0) {
    window.sessionStorage.removeItem(PENDING_MINT_CONTRACT_UTXOS_KEY);
    return;
  }

  window.sessionStorage.setItem(PENDING_MINT_CONTRACT_UTXOS_KEY, JSON.stringify(reservations));
}

function prunePendingMintContractReservations(): PendingMintFundingReservation[] {
  const now = Date.now();
  const reservations = readPendingMintContractReservations().filter((reservation) => {
    return now - reservation.reservedAt < PENDING_MINT_FUNDING_TTL_MS;
  });

  writePendingMintContractReservations(reservations);
  return reservations;
}

function getPendingMintContractOutpointKeys(): string[] {
  return prunePendingMintContractReservations().map((reservation) => reservation.key);
}

function reservePendingMintContractOutpointKey(key: string): void {
  const now = Date.now();
  const reservations = prunePendingMintContractReservations();
  const merged = new Map(reservations.map((reservation) => [reservation.key, reservation]));
  merged.set(key, { key, reservedAt: now });
  writePendingMintContractReservations(Array.from(merged.values()));
}

function releasePendingMintContractOutpointKey(key: string | null): void {
  if (!key) {
    return;
  }

  const reservations = prunePendingMintContractReservations().filter((reservation) => {
    return reservation.key !== key;
  });

  writePendingMintContractReservations(reservations);
}

async function fetchBlockHeight(
  preferredBlockHeight: number | undefined,
  queryClient: { getQueryData: (key: unknown[]) => unknown }
): Promise<number> {
  if (typeof preferredBlockHeight === 'number' && preferredBlockHeight > 0) {
    return preferredBlockHeight;
  }

  // `useBlockHeight` polls this into the query cache continuously, so an extra round trip on
  // the mint path is only warranted when nothing has populated it yet.
  const cachedBlockHeight = queryClient.getQueryData(['blockHeight']);
  if (typeof cachedBlockHeight === 'number' && cachedBlockHeight > 0) {
    return cachedBlockHeight;
  }

  const response = await fetch('/api/block-height', {
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch block height: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const latestBlockHeight = data.height || data.blocks || data.blockHeight || 0;

  if (typeof latestBlockHeight !== 'number' || latestBlockHeight <= 0) {
    throw new Error('Block height response is invalid');
  }

  return latestBlockHeight;
}

function internalizeMintAfterBroadcast(params: {
  rawtx: string;
  builtTx: Transaction;
  contractSats: number;
  fundingAddress: string;
  unlockHeight: number;
  postTxid: string;
  tokenId?: string;
  spentFundingOutpoints: string[];
  rewardPkhHex: string;
  mintId: string;
  toast: ToastFunction;
  onComplete?: () => void | Promise<void>;
}): void {
  void (async () => {
    try {
      const {
        findMintOutputIndexesFromSdkTx,
        internalizeBrc100MintResults,
      } = await import('@/app/lib/brc100/internalize');
      const fundingScriptHex = new P2PKH().lock(params.fundingAddress).toHex();
      const { lockOutputIndex, changeOutputIndex } = findMintOutputIndexesFromSdkTx(
        params.builtTx,
        fundingScriptHex
      );
      const internalizeResult = await internalizeBrc100MintResults({
        rawtx: params.rawtx,
        lockOutputIndex,
        changeOutputIndex,
        lockAmount: params.contractSats,
        unlockHeight: params.unlockHeight,
        likedTxid: params.postTxid,
        tokenId: params.tokenId,
        spentFundingOutpoints: params.spentFundingOutpoints,
        rewardPkhHex: params.rewardPkhHex,
      });
      console.log('[mint-beef] BRC-100 internalize', {
        mintId: params.mintId,
        lockOutputIndex,
        changeOutputIndex,
        ...internalizeResult,
      });
      if (internalizeResult.errors.length > 0) {
        const failedInternalize = internalizeResult.errors.some((error) =>
          error.startsWith('internalizeAction')
        );
        const missedReward = internalizeResult.errors.some((error) =>
          error.toLowerCase().includes('reward')
        );
        params.toast({
          title: 'Mint submitted',
          description: failedInternalize
            ? 'Wallet basket update had an issue — lock is on-chain; check /basket/details after refresh.'
            : missedReward
              ? 'The lock is on-chain, but HandCash did not accept the minted tokens into Collectables. Try again from /basket/details.'
              : 'Wallet basket update had an issue — lock is on-chain; check /basket/details after refresh.',
          duration: 4000,
        });
      }
    } catch (internalizeError) {
      console.warn('[mint-beef] BRC-100 internalize failed:', internalizeError);
      params.toast({
        title: 'Mint submitted',
        description:
          'Could not update BRC-100 baskets — lock is on-chain; try again from /basket/details later.',
        duration: 4000,
      });
    } finally {
      try {
        await params.onComplete?.();
      } catch (refreshError) {
        console.warn('[mint-beef] failed to refresh basket balance after internalize:', refreshError);
      }
    }
  })();
}

export async function handleConfirmLockAction(params: {
  satsToLock: number;
  blocksToLock: number;
  post: PostType;
  blockHeight?: number;
  queryClient: any;
  toast: ToastFunction;
  walletContext: any;
  user: { id: string } | null | undefined;
  setIsProcessing: (v: boolean) => void;
  setProgress: (v: number) => void;
  _retryAttempt?: number;
}): Promise<string | null> {
  const {
    satsToLock,
    blocksToLock,
    post,
    blockHeight,
    queryClient,
    toast,
    walletContext,
    user,
    setIsProcessing,
    setProgress,
    _retryAttempt = 0,
  } = params;


  const {
    walletAddress: senderWalletAddress,
    ownerAddress: senderOwnerAddress,
    isWalletReady,
  } = walletContext || {};

  if (!user) {
    toast({
      variant: 'destructive',
      title: 'Authentication Required',
      description: 'Please log in to lock satoshis on this post.',
      duration: 3000,
    });
    return null;
  }

  if (!senderWalletAddress || !senderOwnerAddress) {
    toast({
      variant: 'destructive',
      title: 'Basket Setup Required',
      description: 'Wallet setup is incomplete. Please connect your BRC-100 wallet first.',
      duration: 3000,
    });
    return null;
  }

  if (!isWalletReady) {
    toast({
      variant: 'default',
      title: 'Basket Required',
      description: 'Connect a basket to lock satoshis on posts',
      duration: 2000,
    });
    return null;
  }

  if (!resolvePostCreatorAddress(post)) {
    toast({
      variant: 'destructive',
      title: 'Creator Address Missing',
      description: 'This post has no verified creator address and cannot be lock-liked.',
      duration: 3000,
    });
    return null;
  }

  setIsProcessing(true);
  setProgress(25);
  let reservedFundingOutpointKeys: string[] = [];
  let reservedContractOutpointKey: string | null = null;
  let keepFundingReservations = false;
  let keepContractReservation = false;
  const mintId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const mintStartedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const mintStartedAtIso = new Date().toISOString();
  let lastMintTimingAt = mintStartedAt;
  const mintTiming = (stepStartedAt?: number, options?: { mark?: boolean }) => {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const timing = {
      stepMs: stepStartedAt === undefined ? undefined : Math.round(now - stepStartedAt),
      sinceLastMs: Math.round(now - lastMintTimingAt),
      totalMs: Math.round(now - mintStartedAt),
    };
    if (options?.mark !== false) {
      lastMintTimingAt = now;
    }
    return timing;
  };
  console.log('[mint-beef] mint start', {
    mintId,
    startedAt: mintStartedAtIso,
    timing: mintTiming(undefined, { mark: false }),
  });

  try {
    async function fetchLiveMinterFromOverlay(originId: string): Promise<OverlayMinterResponse> {
      const tMinter0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const excludedKeys = getPendingMintContractOutpointKeys();
      const prefetched = await takePrefetchedOverlayMinter({ originId, excludeKeys: excludedKeys });
      if (prefetched) {
        const data = prefetched.data;
        debugLog('[mint-beef] selected overlay minter', {
          mintId,
          txid: data.txid,
          outputIndex: data.outputIndex,
          supply: data.supply,
          overlayAmount: data.overlayAmount,
          candidateCount: data.candidateCount,
          serverTimings: data.timings,
          rawtxLength: data.rawtx.length,
          fromPrefetch: true,
          prefetchAgeMs: prefetched.ageMs,
          prefetchWaitMs: prefetched.waitMs,
          timing: mintTiming(tMinter0),
        });

        return data;
      }

      const excluded = excludedKeys
        .map((key) => `exclude=${encodeURIComponent(key)}`)
        .join('&');
      const res = await fetch(
        `/api/overlay/minters?originId=${encodeURIComponent(originId)}${excluded ? `&${excluded}` : ''}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Failed to fetch overlay minter: ${res.status} ${res.statusText}`);
      }

      const data = (await res.json()) as OverlayMinterResponse;
      if (!data?.txid || data.outputIndex === undefined || !data.rawtx || data.satoshis === undefined || !data.script) {
        throw new Error('Overlay minter response is incomplete');
      }

      debugLog('[mint-beef] selected overlay minter', {
        mintId,
        txid: data.txid,
        outputIndex: data.outputIndex,
        supply: data.supply,
        overlayAmount: data.overlayAmount,
        candidateCount: data.candidateCount,
        serverTimings: data.timings,
        rawtxLength: data.rawtx.length,
        fromPrefetch: false,
        timing: mintTiming(tMinter0),
      });

      return data;
    }

    const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID as string | undefined;
    if (!originId) {
      throw new Error('LLM-21 origin not configured');
    }

    const fundingAddress = walletContext.walletAddress;
    let fundingParentPrefetchPromise: Promise<FundingParentPrefetchResponse> | null = null;
    let settledFundingParents: FundingParentPrefetchResponse | null = null;
    const trackFundingParentPrefetch = (
      promise: Promise<FundingParentPrefetchResponse>
    ): Promise<FundingParentPrefetchResponse> => {
      settledFundingParents = null;
      promise
        .then((result) => {
          if (fundingParentPrefetchPromise === promise) {
            settledFundingParents = result;
          }
        })
        .catch(() => {});
      return promise;
    };
    const startFundingParentPrefetch = (
      fundingParentTxids: string[],
      phase: 'early' | 'exact'
    ): Promise<FundingParentPrefetchResponse> => {
      const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      debugLog('[mint-beef] funding parent prefetch start', {
        mintId,
        phase,
        fundingParentTxids,
        timing: mintTiming(undefined, { mark: false }),
      });

      return (async () => {
        try {
          const res = await fetch('/api/beef-cache', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fundingParentTxids }),
          });
          const elapsedMs = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
          );
          if (!res.ok) {
            console.warn('[mint-beef] funding parent prefetch failed', {
              mintId,
              phase,
              status: res.status,
              statusText: res.statusText,
              elapsedMs,
            });
            return { parents: [], skipped: [], elapsedMs };
          }
          const body = (await res.json()) as FundingParentPrefetchResponse;
          return {
            parents: Array.isArray(body.parents) ? body.parents : [],
            skipped: Array.isArray(body.skipped) ? body.skipped : [],
            elapsedMs,
          };
        } catch (error) {
          const elapsedMs = Math.round(
            (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt
          );
          console.warn('[mint-beef] funding parent prefetch threw', {
            mintId,
            phase,
            error,
            elapsedMs,
          });
          return { parents: [], skipped: [], elapsedMs };
        }
      })();
    };

    const tFundingFetch0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const walletPaymentModulePromise = import('@/app/lib/wallet-payment');
    const excludedFundingKeysAtStart = getPendingMintFundingOutpointKeys();
    const prefetchedFundingState = getPrefetchedFundingState({
      fundingAddress,
      satsToLock,
      excludeKeys: excludedFundingKeysAtStart,
    });
    const availableFundingUtxosPromise: Promise<FundingUtxoPrefetchResult> =
      prefetchedFundingState?.availableFundingUtxosPromise ??
      walletPaymentModulePromise
        .then(({ fetchAvailablePaymentUTXOs }) =>
          (fetchAvailablePaymentUTXOs(fundingAddress) as Promise<AvailablePaymentUtxo[]>).then((utxos) => ({ utxos }))
        )
        .catch((error) => ({ error }));
    debugLog('[mint-beef] funding UTXOs prefetch start', {
      mintId,
      fundingAddress,
      fromPrefetch: Boolean(prefetchedFundingState),
      prefetchAgeMs: prefetchedFundingState?.ageMs,
      timing: mintTiming(undefined, { mark: false }),
    });
    const earlyFundingParentPrefetchPromise =
      prefetchedFundingState?.earlyFundingParentPrefetchPromise ??
      Promise.all([
        walletPaymentModulePromise,
        availableFundingUtxosPromise,
      ])
        .then(([{ selectPaymentUTXOs }, availableResult]) => {
          if ('error' in availableResult) {
            return null;
          }

          // Match prepared mint packs: lock + headroom. Service fee / dust are paid from
          // headroom slack — do not inflate past an exact pack or we double-spend a second UTXO.
          const preliminaryRequiredSatoshis = Math.max(
            1,
            satsToLock + MINT_FUNDING_INPUT_HEADROOM_SATS
          );
          const preliminaryUtxos = selectPaymentUTXOs(
            fundingAddress,
            preliminaryRequiredSatoshis,
            availableResult.utxos,
            excludedFundingKeysAtStart
          ) as PaymentUtxo[];
          if (preliminaryUtxos.length === 0) {
            return null;
          }

          const outpointKeys = preliminaryUtxos.map((utxo) =>
            toFundingOutpointKey(utxo.txId, utxo.outputIndex)
          );
          const fundingParentTxids = Array.from(
            new Set(preliminaryUtxos.map((utxo) => utxo.txId).filter(Boolean))
          );
          return {
            outpointKeys,
            fundingParentTxids,
            prefetchPromise: startFundingParentPrefetch(fundingParentTxids, 'early'),
          };
        })
        .catch((error) => {
          console.warn('[mint-beef] early funding parent selection failed', { mintId, error });
          return null;
        });

    const tInitialLookup0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const [, latestBlockHeight, selectedMinter] = await Promise.all([
      ensureLlmArtifactPrefetch(),
      fetchBlockHeight(blockHeight, queryClient),
      fetchLiveMinterFromOverlay(originId),
    ]);
    console.log('[mint-beef] initial lookup complete', {
      mintId,
      latestBlockHeight,
      usedPropBlockHeight: typeof blockHeight === 'number' && blockHeight > 0,
      timing: mintTiming(tInitialLookup0),
    });

    const overlayMinterBeefPrefetchPromise = startOverlayMinterBeefPrefetch({
      originId,
      txid: selectedMinter.txid,
    });

    reservedContractOutpointKey = toFundingOutpointKey(selectedMinter.txid, selectedMinter.outputIndex);
    reservePendingMintContractOutpointKey(reservedContractOutpointKey);
    // Pre-warm a *different* leased branch from the overlay pool while this mint is signing/submitting
    // (the reservation above excludes our current branch so users spread across branches).
    reprimeOverlayMinterPrefetch(originId);

    const fromUTXO = {
      txId: selectedMinter.txid,
      outputIndex: selectedMinter.outputIndex,
      satoshis: selectedMinter.satoshis,
      script: selectedMinter.script,
    };

    const latestContract = LockLikeMint1ColorParallelRunar.fromMinterUtxo(fromUTXO);
    const likedTxid = utf8ToHex(post.txid);
    const appName = utf8ToHex(process.env.NEXT_PUBLIC_APP_NAME || 'bitcoin');
    const contractSats = Number(latestContract.sats);
    const contractBlocks = Number(latestContract.blocks);
    const contractPlatformFeeSats = parseFeeOutputSatoshis(latestContract.platformFeeOutput);
    const contractCreatorFeeSats = Number(latestContract.creatorFeeSats);
    const contractServiceFeeSats = contractPlatformFeeSats + contractCreatorFeeSats;

    if (satsToLock !== contractSats || blocksToLock !== contractBlocks) {
      console.warn('Lock config mismatch; using contract values', {
        requestedSatsToLock: satsToLock,
        contractSats,
        requestedBlocksToLock: blocksToLock,
        contractBlocks,
      });
    }

    setProgress(50);
    const lockAmount = BigInt(contractSats);
    const nextContractOutputIndex =
      latestContract.supply - latestContract.calculateReward(lockAmount) > BigInt(0) ? 0 : undefined;

    // walletAddress is the derived BRC-100 funding address.
    const payPkhHex = pkhHexFromAddress(senderWalletAddress);
    const ownerPkhHex = pkhHexFromAddress(senderOwnerAddress || senderWalletAddress);
    const changePkhHex = pkhHexFromAddress(fundingAddress);

    // payPkhHex receives the locked satoshis, ownerPkhHex the minted VZN.
    // Resolve creatorPkhHex from the post author's address.
    // Never fall back to the locker's own address — posts without a valid creator address cannot be lock-liked.
    const resolveCreatorPkhHex = (): string => {
      const candidates = [
        post.author_address,
        post.wallet_address,
      ];
      for (const candidate of candidates) {
        if (typeof candidate !== 'string' || !candidate.trim()) continue;
        try {
          return pkhHexFromAddress(candidate.trim());
        } catch {
          // try next candidate
        }
      }
      throw new Error('This post has no valid creator address and cannot be lock-liked.');
    };
    const creatorPkhHex = resolveCreatorPkhHex();

    const { tx: builtTx } = LockLikeMint1ColorParallelRunar.buildTxForMint(
      latestContract,
      {
        lockTime: latestBlockHeight,
        sequence: 0xfffffffe,
        changeAddress: fundingAddress,
      },
      payPkhHex,
      ownerPkhHex,
      creatorPkhHex,
      lockAmount,
      likedTxid,
      appName
    );

    let fundingAdded = false;
    let changeAmountSats = 0;
    let actualFeeSats = 0;
    const fundingInputPrevouts = new Map<number, FundingInputPrevout>();
    try {
      const tFunding0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const { fetchAvailablePaymentUTXOs, selectPaymentUTXOs } = await walletPaymentModulePromise;
      const excludedOutpointsBeforeFundingFetch = getPendingMintFundingOutpointKeys();
      debugLog('[mint-beef] funding UTXOs select start', {
        mintId,
        excludedPendingOutpointCount: excludedOutpointsBeforeFundingFetch.length,
        fundingAddress,
        timing: mintTiming(undefined, { mark: false }),
      });
      const outputSatoshis = builtTx.outputs.reduce(
        (sum, output) => sum + Number(output.satoshis ?? 0),
        0
      );
      const contractInputSatoshis = Number(selectedMinter.satoshis ?? 1);
      // Match Prepare UTXOs (lock + contract service fee + miner headroom) while also
      // guaranteeing we never underfund actual built outputs + miner fee.
      const exactPackTargetSatoshis = mintFundingOutputSatoshis(
        contractSats,
        contractServiceFeeSats
      );
      const minOutputFundingSatoshis = Math.max(
        1,
        outputSatoshis - contractInputSatoshis + Math.max(1, MINT_FUNDING_INPUT_HEADROOM_SATS - 100)
      );
      const requiredFundingSatoshis = Math.max(
        exactPackTargetSatoshis,
        minOutputFundingSatoshis
      );
      const availableFundingUtxosResult = await availableFundingUtxosPromise;
      if ('error' in availableFundingUtxosResult) {
        throw availableFundingUtxosResult.error;
      }
      const availableFundingUtxos = availableFundingUtxosResult.utxos;
      debugLog('[mint-beef] funding UTXOs prefetch ready', {
        mintId,
        availableCount: availableFundingUtxos.length,
        waitMs: Math.round(
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - tFundingFetch0
        ),
        timing: mintTiming(undefined, { mark: false }),
      });
      let fundingUtxos = selectPaymentUTXOs(
        fundingAddress,
        requiredFundingSatoshis,
        availableFundingUtxos,
        getPendingMintFundingOutpointKeys()
      ) as PaymentUtxo[];

      if (!fundingUtxos.length && prefetchedFundingState) {
        clearFundingPrefetch();
        const freshFundingUtxos = (await fetchAvailablePaymentUTXOs(
          fundingAddress
        )) as AvailablePaymentUtxo[];
        debugLog('[mint-beef] funding UTXOs live retry after empty prefetch', {
          mintId,
          freshCount: freshFundingUtxos.length,
          timing: mintTiming(undefined, { mark: false }),
        });
        fundingUtxos = selectPaymentUTXOs(
          fundingAddress,
          requiredFundingSatoshis,
          freshFundingUtxos,
          getPendingMintFundingOutpointKeys()
        ) as PaymentUtxo[];
      }

      if (!fundingUtxos.length) {
        clearFundingPrefetch();
        setProgress(0);
        toast({
          variant: 'destructive',
          title: 'Insufficient Funds',
          description: 'Go to Basket to prepare UTXOs, then try again.',
          duration: 4000,
        });
        return null;
      }

      const fundingParentTxids = Array.from(new Set(fundingUtxos.map((utxo) => utxo.txId).filter(Boolean)));
      const exactOutpointKeys = fundingUtxos
        .map((utxo) => toFundingOutpointKey(utxo.txId, utxo.outputIndex))
        .sort();
      const earlyPrefetch = await earlyFundingParentPrefetchPromise;
      const earlyOutpointKeys = earlyPrefetch?.outpointKeys.slice().sort() ?? [];
      const canReuseEarlyPrefetch =
        earlyPrefetch !== null &&
        earlyOutpointKeys.length === exactOutpointKeys.length &&
        earlyOutpointKeys.every((key, index) => key === exactOutpointKeys[index]);

      if (canReuseEarlyPrefetch) {
        fundingParentPrefetchPromise = trackFundingParentPrefetch(earlyPrefetch.prefetchPromise);
        debugLog('[mint-beef] funding parent prefetch reused', {
          mintId,
          fundingParentTxids,
          timing: mintTiming(undefined, { mark: false }),
        });
      } else {
        fundingParentPrefetchPromise = trackFundingParentPrefetch(
          startFundingParentPrefetch(fundingParentTxids, 'exact')
        );
        debugLog('[mint-beef] funding parent prefetch selection changed', {
          mintId,
          earlyFundingParentTxids: earlyPrefetch?.fundingParentTxids ?? [],
          fundingParentTxids,
          timing: mintTiming(undefined, { mark: false }),
        });
      }

      reservedFundingOutpointKeys = fundingUtxos.map((utxo) => {
        return toFundingOutpointKey(utxo.txId, utxo.outputIndex);
      });
      reservePendingMintFundingOutpointKeys(reservedFundingOutpointKeys);

      for (const utxo of fundingUtxos) {
        const inputIndex = builtTx.inputs.length;
        builtTx.addInput({
          sourceTXID: utxo.txId,
          sourceOutputIndex: utxo.outputIndex,
          sequence: 0xffffffff,
          unlockingScript: new UnlockingScript(),
        });
        fundingInputPrevouts.set(inputIndex, {
          lockingScript: LockingScript.fromHex(utxo.script),
          satoshis: utxo.satoshis,
        });
      }
      // Estimate final serialized size INCLUDING input 0's Rúnar unlocking script
      // (which embeds _codePart + SigHashPreimage + method args), since change is
      // finalized BEFORE computing the input-0 preimage.
      const contractLockingScriptBytes = Math.ceil((selectedMinter.script?.length ?? 0) / 2);
      const estimatedUnlockingScriptBytes = contractLockingScriptBytes + 1024;
      const baseEstimatedBytes = builtTx.toBinary().length + fundingUtxos.length * 148 + 34;
      const estimatedFinalBytes = baseEstimatedBytes + estimatedUnlockingScriptBytes + 256;
      const estimatedFeeSats = Math.ceil((estimatedFinalBytes / 1000) * MINT_TX_FEE_PER_KB);
      const fundingSatSum = fundingUtxos.reduce((sum, u) => sum + u.satoshis, 0);
      const totalInputSatoshis = contractInputSatoshis + fundingSatSum;
      const rawChangeSats = totalInputSatoshis - outputSatoshis - estimatedFeeSats;
      if (rawChangeSats >= 546) {
        changeAmountSats = rawChangeSats;
        builtTx.addOutput({
          lockingScript: new P2PKH().lock(fundingAddress),
          satoshis: changeAmountSats,
        });
      }
      actualFeeSats = totalInputSatoshis - outputSatoshis - changeAmountSats;
      fundingAdded = true;

      debugLog('[mint-beef] funding UTXOs attached', {
        mintId,
        count: fundingUtxos.length,
        fundingSatSum,
        requiredFundingSatoshis,
        outputSatoshis,
        reservedOutpoints: reservedFundingOutpointKeys.length,
        excludedPendingOutpointCountBeforeFetch: excludedOutpointsBeforeFundingFetch.length,
        selectedMinterTxid: selectedMinter.txid,
        selectedMinterRawtxChars: selectedMinter.rawtx.length,
        fundingParentTxids,
        fundingUtxos: fundingUtxos.map((utxo) => ({
          txid: utxo.txId,
          vout: utxo.outputIndex,
          satoshis: utxo.satoshis,
          confirmed: utxo.confirmed,
          height: utxo.height,
          confirmations: utxo.confirmations,
        })),
        timing: mintTiming(tFunding0),
      });
    } catch (e) {
      console.warn('Error adding funding input:', e);
      setProgress(0);
      toast({
        variant: 'destructive',
        title: 'Funding Input Error',
        description: 'Could not add the funding input. The mint BEEF must include it. Please try again.',
        duration: 4000,
      });
      return null;
    }

    const tUnlock0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const unlockingScript = buildDirectMintUnlockingScript({
      tx: builtTx,
      inputIndex: 0,
      lockingScriptHex: fromUTXO.script,
      satoshis: fromUTXO.satoshis,
      lockPkhHex: payPkhHex,
      rewardPkhHex: ownerPkhHex,
      creatorPkhHex,
      lockAmount,
      likedTxidHex: likedTxid,
      appNameHex: appName,
      changePkhHex,
      changeAmount: BigInt(changeAmountSats),
    });
    const tUnlock1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    console.log('[mint-beef] unlock script', {
      mintId,
      ms: Math.round(tUnlock1 - tUnlock0),
      scriptBytes: unlockingScript.toBinary().length,
      inputCount: builtTx.inputs.length,
      outputCount: builtTx.outputs.length,
      timing: mintTiming(tUnlock0),
    });

    builtTx.inputs[0].unlockingScript = unlockingScript;

    const tSign0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (fundingAdded) {
      // Input 0 is the contract; the rest are funding inputs the wallet owns.
      const fundingInputIndexes = builtTx.inputs
        .map((_: unknown, index: number) => index)
        .filter((index: number) => index !== 0);
      await signBrc100FundingInputs(builtTx, fundingInputIndexes, fundingInputPrevouts);
    }
    const tSign1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const rawtx = builtTx.toHex();
    const rawTxBytes = Math.floor(rawtx.length / 2);
    console.log('[mint-beef] tx serialized (pre-beef-cache)', {
      mintId,
      signMs: fundingAdded ? Math.round(tSign1 - tSign0) : 0,
      rawtxChars: rawtx.length,
      rawTxBytes,
      actualFeeSats,
      effectiveFeePerKb: rawTxBytes > 0 ? Math.round((actualFeeSats / rawTxBytes) * 1000) : 0,
      inputCount: builtTx.inputs.length,
      outputCount: builtTx.outputs.length,
      fundingAdded,
      timing: mintTiming(tSign0),
    });

    // Server builds BEEF and submits it directly so the browser never shuttles the multi-MB BEEF.
    setProgress(60);
    let txid: string = '';
    let newLikeData: { txid: string } & Record<string, unknown> | null = null;

    try {
      const overlayTopic = `tm_${originId}`;
      const tBeefSubmit0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      // Do not block the main /api/beef-cache POST on in-flight prefetch promises:
      // the server already deduplicates in-flight rawtx, merkle-path, and overlay parent BEEF fetches.
      // If fundingParentPrefetch already settled during signing, include its parents with 0ms wait.
      void overlayMinterBeefPrefetchPromise.catch(() => {});
      const prefetchedFundingParents = settledFundingParents ?? {
        parents: [],
        skipped: [],
        elapsedMs: 0,
      };
      debugLog('[mint-beef] beef-cache build+submit POST start', {
        mintId,
        rawtxChars: rawtx.length,
        selectedMinterTxid: selectedMinter.txid,
        prefetchedFundingParentCount: prefetchedFundingParents.parents.length,
        fundingParentPrefetchSettled: settledFundingParents !== null,
        timing: mintTiming(undefined, { mark: false }),
      });
      setProgress(80);
      const res = await fetch('/api/beef-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawtx,
          originId,
          selectedMinterTxid: selectedMinter.txid,
          fundingParents: prefetchedFundingParents.parents,
          submitOverlay: true,
          topics: [overlayTopic],
          likeSubmit: {
            contractId: originId,
            contractInputTxid: selectedMinter.txid,
            contractInputVout: selectedMinter.outputIndex,
            contractOutputVout: nextContractOutputIndex ?? null,
            postTxid: post.txid,
            satsAmount: contractSats,
            blocksLocked: contractBlocks,
            blockHeight: latestBlockHeight,
            unlockHeight: latestBlockHeight + contractBlocks,
            rewardAmount: Number(latestContract.calculateReward(lockAmount)),
          },
        }),
      });
      const tBeefSubmit1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

      const data = (await res.json().catch(() => ({}))) as {
        txid?: string
        overlay?: unknown
        topics?: string[]
        like?: { txid: string } & Record<string, unknown>
        error?: string
        overlayAccepted?: boolean
        timings?: {
          buildBeefMs?: number
          overlaySubmitMs?: number
          likePersistMs?: number
          [key: string]: unknown
        }
      };

      if (!res.ok) {
        console.warn('[mint-beef] beef-cache build+submit failed', {
          mintId,
          status: res.status,
          statusText: res.statusText,
          ms: Math.round(tBeefSubmit1 - tBeefSubmit0),
          response: data,
        });
        if (data.overlayAccepted && typeof data.txid === 'string') {
          const tRecovery0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const recoveryResponse = await fetch('/api/likes/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              txid: data.txid,
              rawtx,
              contractId: originId,
              contractInputTxid: selectedMinter.txid,
              contractInputVout: selectedMinter.outputIndex,
              contractOutputVout: nextContractOutputIndex ?? null,
              postTxid: post.txid,
              satsAmount: contractSats,
              blocksLocked: contractBlocks,
              blockHeight: latestBlockHeight,
              unlockHeight: latestBlockHeight + contractBlocks,
              rewardAmount: Number(latestContract.calculateReward(lockAmount)),
            }),
          });
          const recoveryBody = (await recoveryResponse.json().catch(() => ({}))) as {
            like?: { txid: string } & Record<string, unknown>;
            error?: string;
          };
          console.log('[mint-beef] like persistence recovery', {
            mintId,
            txid: data.txid,
            status: recoveryResponse.status,
            ok: recoveryResponse.ok,
            timing: mintTiming(tRecovery0),
          });
          if (recoveryResponse.ok && recoveryBody.like) {
            txid = data.txid;
            newLikeData = recoveryBody.like;
          } else {
            throw new Error(recoveryBody.error || data.error || 'Failed to persist like after overlay submit');
          }
        } else {
          const overlayRecord = data.overlay as
            | { message?: unknown; error?: unknown; description?: unknown }
            | undefined;
          const broadcastError =
            typeof overlayRecord?.message === 'string'
              ? overlayRecord.message
              : typeof overlayRecord?.error === 'string'
                ? overlayRecord.error
                : typeof overlayRecord?.description === 'string'
                  ? overlayRecord.description
                  : typeof data.error === 'string'
                    ? data.error
                    : undefined;
          const errorText =
            broadcastError ?? `Overlay submit failed: ${res.status} ${res.statusText}`;
          const isFundingConflict =
            res.status === 409 ||
            /UTXO_SPENT|DOUBLE_SPEND|already spent|Duplicate transaction/i.test(errorText);
          const isTransientOverlayError =
            res.status >= 500 ||
            /Unable to process submitted transaction octet-stream|internal error/i.test(errorText);
          const isRetryableConflict = isFundingConflict || isTransientOverlayError;
          const MAX_CONFLICT_RETRIES = 3;
          if (isRetryableConflict && _retryAttempt < MAX_CONFLICT_RETRIES) {
            const nextAttempt = _retryAttempt + 1;
            const jitterMs = Math.round(150 + Math.random() * 300);
            console.warn('[mint-beef] retryable overlay error detected, retrying with fresh minter', {
              mintId,
              attempt: nextAttempt,
              maxRetries: MAX_CONFLICT_RETRIES,
              jitterMs,
              status: res.status,
              errorText,
              isFundingConflict,
              isTransientOverlayError,
              excludedFunding: isFundingConflict ? reservedFundingOutpointKeys : [],
              excludedContract: reservedContractOutpointKey,
            });
            // On explicit UTXO conflict, exclude both funding and minter UTXOs.
            // On transient 500/octet-stream errors, release funding BEFORE recursing — otherwise
            // `finally` wouldn't run until after the retry returns, starving a 1-UTXO wallet.
            keepFundingReservations = isFundingConflict;
            if (!isFundingConflict && reservedFundingOutpointKeys.length > 0) {
              releasePendingMintFundingOutpointKeys(reservedFundingOutpointKeys);
              reservedFundingOutpointKeys = [];
            }
            keepContractReservation = true;
            clearLockMintPrefetch();
            await new Promise((resolve) => setTimeout(resolve, jitterMs));
            return await handleConfirmLockAction({
              ...params,
              _retryAttempt: nextAttempt,
            });
          }
          throw new Error(errorText);
        }
      }

      if (!newLikeData) {
        txid = typeof data.txid === 'string' ? data.txid : '';
        newLikeData = data.like ?? null;
      }

      console.log('[mint-beef] beef-cache build+submit ok', {
        mintId,
        txid,
        httpStatus: res.status,
        overlay: data.overlay,
        topics: data.topics,
        timings: data.timings,
        timing: mintTiming(tBeefSubmit0),
      });
      debugLog('[mint-beef] beef-cache build+submit response', { mintId, response: data });

      if (!txid) {
        throw new Error('No TXID returned from overlay submit');
      }
      if (!newLikeData) {
        throw new Error('No persisted like returned from overlay submit');
      }

      // Optimistically update the post's visible locked sat count right away (0ms latency)
      // without firing a stale cached refetch that could race the refresh=1 readback below.
      syncLikeAcrossPostCaches(
        queryClient,
        post.txid,
        newLikeData as NonNullable<HydratedPost['likes']>[number]
      );

      // Read back the freshly admitted lock-likes directly from 1sat-stack (bypassing CloudFront
      // and Lambda's 5s snapshot) so both the Lock Terminal popover and exact sat totals sync.
      const postKey = post.txid.toLowerCase();
      const readbackSeq = (postReadbackSeq.get(postKey) ?? 0) + 1;
      postReadbackSeq.set(postKey, readbackSeq);
      const refreshParams = new URLSearchParams({
        post: post.txid,
        refresh: '1',
      });
      if (latestBlockHeight > 0) {
        refreshParams.set('tip', String(latestBlockHeight));
      }
      void fetch(`/api/overlay/lock-likes?${refreshParams.toString()}`, {
        cache: 'no-store',
      })
        .then(async (refreshRes) => {
          if (!refreshRes.ok) throw new Error(`refresh failed (${refreshRes.status})`);
          if (postReadbackSeq.get(postKey) !== readbackSeq) return;
          const body = (await refreshRes.json()) as {
            likesByPost?: Record<
              string,
              Array<{ txid?: string; sats_amount: number; unlock_height: number }>
            >;
          };
          if (postReadbackSeq.get(postKey) !== readbackSeq) return;
          const freshLikes = body.likesByPost?.[postKey];
          if (Array.isArray(freshLikes)) {
            const activeFresh =
              latestBlockHeight > 0
                ? freshLikes.filter((row) => row.unlock_height > latestBlockHeight)
                : freshLikes;
            if (areAllRecentLocalLikesPresent(post.txid, freshLikes)) {
              queryClient.setQueryData(['lock-likes', post.txid], freshLikes);
            } else {
              void queryClient.invalidateQueries({ queryKey: ['lock-likes', post.txid] });
            }
            patchLockSummariesAcrossPostCaches(queryClient, {
              [postKey]: {
                totalSats: activeFresh.reduce((sum, row) => sum + row.sats_amount, 0),
                count: activeFresh.length,
              },
            });
          }
        })
        .catch(() => {
          if (postReadbackSeq.get(postKey) === readbackSeq) {
            void queryClient.invalidateQueries({ queryKey: ['lock-likes', post.txid] });
          }
        });

      // Refresh all visited TOP sub-tabs and user vault-locks totals in the background
      // so switching from `all` to `100` (etc.) immediately reflects the new lock.
      void queryClient.invalidateQueries({
        queryKey: ['posts', 'top'],
        refetchType: 'all',
      });
      void queryClient.invalidateQueries({
        queryKey: ['likes'],
        refetchType: 'active',
      });
      // Immediately reflect the minted reward in NetworkStatsPanel / mobile FAB and pull the
      // new overlay head so CloudFront caches `/api/network-stats?v=<newHead>` right away.
      applyOptimisticNetworkStatsDelta(Number(latestContract.calculateReward(lockAmount)));
      void pollMinterHeadNow({ refresh: true });
      keepFundingReservations = true;
      keepContractReservation = true;
      // Reservations are now held, so the re-warmed prefetch will skip the outpoints this mint
      // consumed and a follow-up lock can start from a hit instead of a cold overlay lookup.
      // Keyed on satsToLock to match what the next lock looks the funding snapshot up by.
      reprimeLockMintPrefetch({
        originId,
        fundingAddress,
        contractSats: satsToLock,
        serviceFeeSats: contractServiceFeeSats,
      });
      const balanceRefresh = walletContext.fetchDetailedBalance?.();
      if (balanceRefresh) {
        void balanceRefresh.catch((balanceError: unknown) => {
          console.warn('mint - failed to refresh wallet balance after broadcast', balanceError);
        });
      }

      // Wallet basket updates open more HandCash prompts. The mint is already
      // accepted, so those prompts must not hold the success screen.
      const spentFundingOutpoints = [...reservedFundingOutpointKeys];
      void internalizeMintAfterBroadcast({
        rawtx,
        builtTx,
        contractSats,
        fundingAddress,
        unlockHeight: latestBlockHeight + contractBlocks,
        postTxid: post.txid,
        tokenId: originId,
        spentFundingOutpoints,
        rewardPkhHex: ownerPkhHex,
        mintId,
        toast,
        onComplete: () => walletContext.fetchDetailedBalance?.(),
      });

    } catch (e: any) {
      console.warn('mint - broadcast failed:', e);
      throw e;
    }

    if (!newLikeData) {
      throw new Error('Failed to save like');
    }

    setProgress(100);
    console.log('[mint-beef] mint complete', {
      mintId,
      txid,
      timing: mintTiming(),
    });

    return txid;
  } catch (error: any) {
    console.error('Error locking like:', error);
    setProgress(0);
    toast({
      variant: 'destructive',
      title: 'Error Locking Like',
      description: error?.message || error?.toString() || 'Failed to lock like. Please try again.',
      duration: 5000,
    });
    return null;
  } finally {
    if (!keepFundingReservations && reservedFundingOutpointKeys.length > 0) {
      releasePendingMintFundingOutpointKeys(reservedFundingOutpointKeys);
    }
    if (!keepContractReservation) {
      releasePendingMintContractOutpointKey(reservedContractOutpointKey);
    }
    setIsProcessing(false);
  }
}


