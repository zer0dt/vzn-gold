import React, { useState, useCallback, useEffect, useRef } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, ChevronDown, Cpu, Heart, Lock, Loader2, LogIn, Sparkles, Zap } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import { ThinkingOrb } from "thinking-orbs";
import { useToast } from "@/app/hooks/use-toast";
import { useAuth } from "@/app/contexts/AuthContext";
import { formatUSD, formatBlocksToTime, formatShortTxid } from '@/app/lib/utils';
import { formatProfileDisplayName } from '@/app/lib/display-username';
import { profilePath } from '@/app/lib/profile-path';
import { useWallet } from "@/app/hooks/use-wallet";
import { useVznContractConfig } from '@/app/hooks/use-vzn-contract-config';
import { useInstantMint } from '@/app/hooks/use-instant-mint';
import { formatTokenTicker } from '@/app/lib/formatTokenTicker';
import { ensureLlmArtifactPrefetch, startLockMintPrefetch } from '@/app/lib/mint-prefetch';
import { formatProgressElapsedTime, getTransactionProgressLabel } from '@/app/lib/transaction-progress';
import { isLikelyP2pkhAddress } from './postUtils';

type LockSheetProps = {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  postTxid: string;
  bsvPrice: number | null;
  isPriceError: boolean;
  isLocking: boolean;
  progress: number;
  creatorName?: string | null;
  creatorBapId?: string | null;
  creatorAvatarUrl?: string | null;
  creatorAddress?: string | null;
  onConfirmLock: (sats: number, blocks: number) => Promise<string | null>;
  onRequestLogin?: () => void;
};

type LockView = 'form' | 'processing' | 'success';

const GOLD_TEXT =
  'text-transparent bg-clip-text bg-gradient-to-r from-[#FBBF24] via-[#F59E0B] to-[#FBBF24]';

const PRIMARY_CTA =
  'vzn-liquid-glass-btn vzn-liquid-glass-btn-active group inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-55';

const PRIMARY_CTA_HOVER_OVERLAY =
  'pointer-events-none absolute inset-0 bg-gradient-to-r from-amber-400/0 via-amber-400/10 to-amber-400/0 opacity-0 transition-opacity group-hover:opacity-100';

const GHOST_PILL =
  'vzn-liquid-glass-btn inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-60';

/** Estimated miner fee for a ~23 KB 1Color mint tx at 150 sat/KB. */
const ESTIMATED_MINER_FEE_SATS = 3500;

function formatFeeUSD(sats: number, bsvPrice: number): string {
  const usd = (sats / 1e8) * bsvPrice;
  if (!Number.isFinite(usd) || usd <= 0) return '$0.0000';
  if (usd >= 1) return `$${usd.toFixed(2)}`;
  if (usd >= 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(5)}`;
}

function formatApproxLockDuration(blocks: number): string {
  const days = (blocks * 10) / (60 * 24);
  if (days >= 1 && days < 30) {
    return `~${Math.round(days)}d`;
  }
  return formatBlocksToTime(blocks).replace('≈', '~');
}

function ContractValueSpinner({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      <span className="text-sm">{label}</span>
    </span>
  );
}

/**
 * A modal dialog component for users to confirm locking satoshis to a post.
 */
export const LockSheet = ({
  isOpen,
  onOpenChange,
  postTxid,
  bsvPrice,
  isPriceError,
  isLocking,
  progress,
  creatorName,
  creatorBapId,
  creatorAvatarUrl,
  creatorAddress,
  onConfirmLock,
  onRequestLogin,
}: LockSheetProps) => {
  const {
    contractSats,
    contractBlocks,
    contractServiceFeeSats,
    contractPlatformFeeSats,
    contractCreatorFeeSats,
    contractLim,
    tokenSymbol,
    isLoading: isContractConfigLoading,
    isError: isContractConfigError,
  } = useVznContractConfig(isOpen);
  const hasCreatorAddress = isLikelyP2pkhAddress(creatorAddress);
  const creatorLabel = formatProfileDisplayName(creatorName, {
    bapId: creatorBapId,
    fallback:
      creatorBapId?.trim() ||
      (creatorAddress
        ? `${creatorAddress.slice(0, 6)}…${creatorAddress.slice(-4)}`
        : 'Post creator'),
  });
  const creatorInitial = (creatorLabel.replace(/^@/, '')[0] || 'C').toUpperCase();
  const creatorProfileLink = profilePath({ bap_id: creatorBapId });
  const parsedLim = contractLim ? Number(contractLim) : NaN;
  const mintTokenAmount = Number.isFinite(parsedLim) && parsedLim > 0 ? Math.floor(parsedLim) : 1000;
  const mintInFlight = useRef(false);
  const broadcastStartedAt = useRef<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [mintDurationMs, setMintDurationMs] = useState<number | null>(null);
  const [view, setView] = useState<LockView>('form');
  const [successTxid, setSuccessTxid] = useState<string | null>(null);
  const [showFeeDetails, setShowFeeDetails] = useState(false);
  const reduceMotion = useReducedMotion();
  const { toast } = useToast();
  const { user } = useAuth();
  const { isWalletReady, walletAddress } = useWallet();
  const { isInstantMintEnabled, setInstantMint } = useInstantMint();

  const handleOpenChange = (open: boolean) => {
    onOpenChange(open);
  };

  const validateInput = useCallback(() => {
    if (!bsvPrice || isPriceError) {
      toast({ variant: "destructive", title: "Price Error", description: "Cannot confirm lock without BSV price.", duration: 2000 });
      return false;
    }
    if (!user) {
      toast({ variant: "default", title: "Login Required", description: "Please login to continue", duration: 2000 });
      return false;
    }
    if (!isWalletReady) {
      toast({ variant: "default", title: "Basket Required", description: "Connect a basket to lock satoshis", duration: 2000 });
      return false;
    }
    if (!hasCreatorAddress) {
      toast({ variant: "destructive", title: "Creator Address Missing", description: "This post has no verified creator address and cannot be lock-liked.", duration: 3000 });
      return false;
    }
    if (isContractConfigLoading || contractSats === null || contractBlocks === null) {
      toast({ variant: "default", title: "Loading Contract", description: "Fetching live lock settings from the contract.", duration: 2000 });
      return false;
    }
    if (isContractConfigError) {
      toast({ variant: "destructive", title: "Contract Error", description: "Could not load the contract lock settings.", duration: 2500 });
      return false;
    }
    return true;
  }, [bsvPrice, isPriceError, toast, user, isWalletReady, hasCreatorAddress, isContractConfigLoading, contractSats, contractBlocks, isContractConfigError]);

  const handleConfirmClick = async () => {
    if (mintInFlight.current || !validateInput()) return;
    mintInFlight.current = true;
    broadcastStartedAt.current = null;
    setElapsedSeconds(0);
    setMintDurationMs(null);
    if (isInstantMintEnabled && contractSats !== null) {
      setInstantMint(true, contractSats);
    }
    setView('processing');
    try {
      const txid = await onConfirmLock(contractSats as number, contractBlocks as number);
      if (txid) {
        setSuccessTxid(txid);
        setView('success');
      } else {
        setView('form');
      }
    } finally {
      mintInFlight.current = false;
    }
  };

  const handleCancel = () => {
    handleOpenChange(false);
  }

  const isBroadcasting = isLocking && progress >= 80 && progress < 95;

  useEffect(() => {
    if (!isBroadcasting || broadcastStartedAt.current != null) return;
    broadcastStartedAt.current = Date.now();
    setElapsedSeconds(0);
  }, [isBroadcasting]);

  useEffect(() => {
    if (!isBroadcasting || broadcastStartedAt.current == null) return;
    const startedAt = broadcastStartedAt.current;
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isBroadcasting]);

  useEffect(() => {
    if (progress < 95 || broadcastStartedAt.current == null) return;
    setMintDurationMs(Date.now() - broadcastStartedAt.current);
    broadcastStartedAt.current = null;
  }, [progress]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    if (!mintInFlight.current) {
      setView('form');
      setSuccessTxid(null);
      setMintDurationMs(null);
      setShowFeeDetails(false);
    }

    void ensureLlmArtifactPrefetch().catch((error) => {
      console.warn('[mint-prefetch] artifact failed', error);
    });

    if (!user || !isWalletReady || !hasCreatorAddress) {
      return;
    }

    startLockMintPrefetch({
      originId: process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID,
      fundingAddress: walletAddress,
      contractSats,
      serviceFeeSats: contractServiceFeeSats,
    });
  }, [contractSats, contractServiceFeeSats, hasCreatorAddress, isOpen, isWalletReady, user, walletAddress]);

  const handleLoginClick = () => {
    handleOpenChange(false);
    onRequestLogin?.();
  };

  const confirmDisabled =
    isLocking ||
    !hasCreatorAddress ||
    !bsvPrice ||
    isPriceError ||
    isContractConfigLoading ||
    isContractConfigError ||
    contractSats === null ||
    contractBlocks === null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && view === 'processing') return;
        handleOpenChange(open);
      }}
    >
      <DialogContent
        liquidGlass
        closeDisabled={view === 'processing'}
        onInteractOutside={(event) => {
          if (view === 'processing') event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (view === 'processing') event.preventDefault();
        }}
        className="gap-0 w-[calc(100%-1.5rem)] max-w-lg p-6"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-56 -translate-x-1/2 rounded-full bg-amber-400/15 blur-3xl"
        />

        <DialogHeader className="sr-only">
          <DialogTitle>Lock Like Mint</DialogTitle>
          <DialogDescription>
            Confirm locking satoshis to mint tokens for this post.
          </DialogDescription>
        </DialogHeader>

        {!user ? (
          <div className="relative pt-6 font-post-sans">
            <div className="vzn-liquid-glass-inset relative overflow-hidden rounded-2xl p-6 text-center">
              <div
                aria-hidden
                className="pointer-events-none absolute -top-12 right-0 h-28 w-28 rounded-full bg-amber-400/15 blur-3xl"
              />
              <div className="relative flex flex-col items-center gap-3">
                <div className="inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-gradient-to-b from-amber-400/25 to-amber-400/5 text-amber-600 dark:border-amber-400/40 dark:text-amber-300">
                  <Lock className="h-7 w-7" />
                </div>
                <h3 className="font-nordwand text-xl font-bold tracking-tight">
                  Authentication required
                </h3>
                <p className="max-w-xs text-sm text-foreground/75 dark:text-muted-foreground">
                  You need to be logged in to lock satoshis to this post.
                </p>
                <button
                  type="button"
                  onClick={handleLoginClick}
                  className={`${PRIMARY_CTA} mt-1 w-full`}
                >
                  <span className={PRIMARY_CTA_HOVER_OVERLAY} />
                  <span className="relative flex items-center gap-2">
                    <LogIn className="h-4 w-4" />
                    Log in to continue
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="relative font-post-sans">
            <AnimatePresence initial={false}>
              {view !== 'success' ? (
                <motion.div
                  key="lock-terms"
                  initial={false}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { duration: 0.38, ease: [0.22, 1, 0.36, 1] }
                  }
                  className="overflow-hidden"
                >
                  <div className="space-y-3 pb-4">
                    <div className="flex h-8 items-center pr-10">
                      <h3 className="font-nordwand text-lg font-bold tracking-tight text-foreground sm:text-xl">
                        Lock
                        <span className="mx-1.5 text-muted-foreground/45" aria-hidden="true">·</span>
                        Like
                        <span className="mx-1.5 text-muted-foreground/45" aria-hidden="true">·</span>
                        Mint
                      </h3>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                      <div
                        className={`vzn-liquid-glass-inset flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-3.5 sm:p-4 ${hasCreatorAddress &&
                          !isContractConfigLoading &&
                          contractCreatorFeeSats === 0
                          ? 'col-span-2'
                          : ''
                          }`}
                      >
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                          <Lock
                            className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400"
                            aria-hidden="true"
                          />
                          <span>Lock</span>
                        </div>

                        <div className="min-w-0 space-y-0.5">
                          {contractSats !== null ? (
                            <>
                              <div className="truncate font-post-mono text-sm font-semibold tabular-nums text-foreground sm:text-base">
                                {contractSats.toLocaleString()} sats
                              </div>
                              <div className="font-post-mono text-xs tabular-nums text-muted-foreground">
                                {!isPriceError && bsvPrice ? (
                                  `~${formatUSD(contractSats, bsvPrice)}`
                                ) : isPriceError ? (
                                  <span className="text-destructive">Price Error</span>
                                ) : (
                                  '—'
                                )}
                              </div>
                            </>
                          ) : (
                            <div className="flex items-center gap-1.5 py-1 text-xs text-muted-foreground">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>Loading…</span>
                            </div>
                          )}
                        </div>

                        <div className="truncate text-xs tabular-nums text-muted-foreground">
                          {contractBlocks !== null ? (
                            <>
                              <span>{contractBlocks.toLocaleString()} blocks</span>
                              <span className="ml-1 text-muted-foreground/80">
                                ({formatApproxLockDuration(contractBlocks)})
                              </span>
                            </>
                          ) : (
                            <span>—</span>
                          )}
                        </div>
                      </div>

                      {!hasCreatorAddress ? (
                        <div className="flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200 sm:p-4">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Like</span>
                            </div>
                            {postTxid ? (
                              <Link
                                href={`/tx/${postTxid}`}
                                onClick={() => handleOpenChange(false)}
                                title={postTxid}
                                className="truncate font-mono text-[10px] text-amber-800/80 transition-colors hover:text-amber-950 dark:text-amber-200/80 dark:hover:text-amber-100"
                              >
                                {formatShortTxid(postTxid, { headChars: 4, tailChars: 4 })}
                              </Link>
                            ) : null}
                          </div>
                          <p className="text-xs leading-snug">
                            No verified creator address. Lock-like minting is disabled.
                          </p>
                        </div>
                      ) : isContractConfigLoading || contractCreatorFeeSats === null || contractCreatorFeeSats > 0 ? (
                        <div className="vzn-liquid-glass-inset flex min-w-0 flex-col justify-between gap-3 rounded-2xl p-3.5 sm:p-4">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                            <Heart
                              className="h-3.5 w-3.5 shrink-0 fill-rose-500/85 text-rose-500 dark:fill-rose-400/85 dark:text-rose-400"
                              aria-hidden="true"
                            />
                            <span>Like</span>
                          </div>

                          <div className="min-w-0 space-y-0.5">
                            {contractCreatorFeeSats !== null ? (
                              <>
                                <div className="truncate font-post-mono text-sm font-semibold tabular-nums text-foreground sm:text-base">
                                  {contractCreatorFeeSats.toLocaleString()} sats
                                </div>
                                <div className="font-post-mono text-xs tabular-nums text-muted-foreground">
                                  {!isPriceError && bsvPrice ? (
                                    `~${formatFeeUSD(contractCreatorFeeSats, bsvPrice)}`
                                  ) : isPriceError ? (
                                    <span className="text-destructive">Price Error</span>
                                  ) : (
                                    '—'
                                  )}
                                </div>
                              </>
                            ) : (
                              <div className="flex items-center gap-1.5 py-1 text-xs text-muted-foreground">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                <span>Loading…</span>
                              </div>
                            )}
                          </div>

                          {creatorProfileLink ? (
                            <Link
                              href={creatorProfileLink}
                              onClick={() => handleOpenChange(false)}
                              title={`View ${creatorLabel}'s profile`}
                              className="group flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-amber-600 dark:hover:text-amber-300"
                            >
                              {creatorAvatarUrl ? (
                                <img
                                  src={creatorAvatarUrl}
                                  alt={creatorLabel}
                                  className="h-4 w-4 shrink-0 rounded-full object-cover ring-1 ring-foreground/10 dark:ring-white/15"
                                />
                              ) : (
                                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/15 font-mono text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                                  {creatorInitial}
                                </span>
                              )}
                              <span className="truncate font-medium text-foreground/85 group-hover:text-amber-600 group-hover:underline dark:group-hover:text-amber-300">
                                {creatorLabel}
                              </span>
                            </Link>
                          ) : (
                            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                              {creatorAvatarUrl ? (
                                <img
                                  src={creatorAvatarUrl}
                                  alt={creatorLabel}
                                  className="h-4 w-4 shrink-0 rounded-full object-cover ring-1 ring-foreground/10 dark:ring-white/15"
                                />
                              ) : (
                                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-amber-500/30 bg-amber-500/15 font-mono text-[9px] font-semibold text-amber-800 dark:text-amber-300">
                                  {creatorInitial}
                                </span>
                              )}
                              <span className="truncate font-medium text-foreground/85">
                                {creatorLabel}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : null}
                    </div>

                    <div className="vzn-liquid-glass-inset relative overflow-hidden rounded-2xl border border-amber-500/25 p-3.5 dark:border-amber-400/20 sm:p-4">
                      <div
                        aria-hidden
                        className="pointer-events-none absolute -right-10 -top-10 h-28 w-28 rounded-full bg-amber-400/15 blur-2xl"
                      />
                      <div className="relative space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-700/90 dark:text-amber-300/90">
                          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Mint Reward</span>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center">
                              <ThinkingOrb
                                state="searching"
                                size={64}
                                speed={0.5}
                                style={{ width: 32, height: 32 }}
                                aria-hidden="true"
                              />
                            </div>
                            <div className="min-w-0 truncate text-sm text-foreground sm:text-[15px]">
                              <span className="font-medium">Vision</span>
                              <span className="ml-1.5 font-mono text-xs uppercase tracking-[0.1em] text-muted-foreground">
                                ({formatTokenTicker(tokenSymbol)})
                              </span>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5 text-right font-post-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300 sm:text-base">
                            {isContractConfigLoading ? (
                              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
                            ) : (
                              <span>
                                +{mintTokenAmount.toLocaleString()} {formatTokenTicker(tokenSymbol)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 pt-0.5">
                      <p className="px-0.5 text-xs text-foreground/70 dark:text-muted-foreground">
                        {contractSats !== null && contractBlocks !== null
                          ? 'Irreversible · '
                          : 'Loading live contract settings · '}
                        <button
                          type="button"
                          onClick={() => setShowFeeDetails((prev) => !prev)}
                          aria-expanded={showFeeDetails}
                          className="inline-flex items-center gap-0.5 font-medium text-foreground/85 underline decoration-foreground/25 underline-offset-2 hover:text-amber-700 hover:decoration-amber-500/60 dark:text-foreground/85 dark:hover:text-amber-300 transition-colors cursor-pointer focus-visible:outline-none"
                        >
                          <span>Fees apply</span>
                          <ChevronDown
                            className={`h-3 w-3 shrink-0 transition-transform duration-200 ${showFeeDetails ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                      </p>

                      <div
                        aria-hidden={!showFeeDetails}
                        inert={!showFeeDetails}
                        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${showFeeDetails ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                          }`}
                      >
                        <div className="overflow-hidden">
                          <div className="vzn-liquid-glass-inset space-y-2 rounded-2xl px-3.5 py-2.5 sm:px-4">
                            {contractPlatformFeeSats !== null && contractPlatformFeeSats > 0 && (
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  <div className="flex h-5 w-5 shrink-0 items-center justify-center">
                                    <ThinkingOrb
                                      state="searching"
                                      size={20}
                                      speed={0.5}
                                      aria-hidden="true"
                                    />
                                  </div>
                                  <div className="min-w-0 truncate text-xs text-foreground">
                                    <span className="text-muted-foreground">Platform · </span>
                                    <span className="font-medium">VZN.gold</span>
                                  </div>
                                </div>
                                <div className="shrink-0 text-right font-post-mono text-xs tabular-nums text-foreground">
                                  <span>{contractPlatformFeeSats.toLocaleString()} sats</span>
                                  {!isPriceError && bsvPrice ? (
                                    <span className="ml-1.5 text-[11px] text-muted-foreground">
                                      ({formatFeeUSD(contractPlatformFeeSats, bsvPrice)})
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            )}

                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-foreground/10 bg-foreground/5 text-muted-foreground dark:border-white/10 dark:bg-white/5">
                                  <Cpu className="h-3 w-3" />
                                </span>
                                <div className="min-w-0 truncate text-xs text-foreground">
                                  <span className="text-muted-foreground">Miner · </span>
                                  <span className="font-medium">BSV Network</span>
                                </div>
                              </div>
                              <div className="shrink-0 text-right font-post-mono text-xs tabular-nums text-foreground">
                                <span>~{ESTIMATED_MINER_FEE_SATS.toLocaleString()} sats</span>
                                {!isPriceError && bsvPrice ? (
                                  <span className="ml-1.5 text-[11px] text-muted-foreground">
                                    ({formatFeeUSD(ESTIMATED_MINER_FEE_SATS, bsvPrice)})
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <AnimatePresence mode="wait" initial={false}>
              {view === 'processing' ? (
                <motion.div
                  key="processing"
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
                  className="flex flex-col items-center gap-4 py-3"
                  role="status"
                  aria-live="polite"
                >
                  <ThinkingOrb
                    state="searching"
                    size={64}
                    speed={0.7}
                    aria-label="Processing lock"
                  />
                  <div className="text-center">
                    <div className="text-sm font-medium text-foreground">
                      {getTransactionProgressLabel(progress)}…
                    </div>
                    {progress >= 80 ? (
                      <div className="mt-1 font-post-mono text-[11px] tabular-nums text-muted-foreground">
                        {formatProgressElapsedTime(elapsedSeconds)}
                      </div>
                    ) : null}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full border border-white/40 bg-foreground/[0.08] dark:border-white/10 dark:bg-black/35">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-150"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </motion.div>
              ) : view === 'success' ? (
                <motion.div
                  key="success"
                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.98 }}
                  transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                  className="flex flex-col items-center gap-4 py-3 text-center"
                  role="status"
                  aria-live="polite"
                >
                  <motion.div
                    initial={{ opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                    className="flex h-16 w-16 items-center justify-center rounded-full border border-amber-400/50 bg-amber-400/10 text-amber-600 dark:text-amber-300"
                  >
                    <Check className="h-8 w-8 stroke-[2]" aria-hidden />
                  </motion.div>
                  <div>
                    <h3 className="font-nordwand text-xl font-bold tracking-tight">
                      Mint successful
                    </h3>
                    {successTxid && (
                      <a
                        href={`https://bananablocks.com/tx/${successTxid}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mx-auto mt-2 block max-w-[18rem] truncate rounded-sm font-post-mono text-[10px] text-amber-600 underline decoration-amber-400/50 underline-offset-2 transition-colors hover:text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 dark:text-amber-300"
                        title={`View ${successTxid} on BananaBlocks`}
                      >
                        {successTxid}
                      </a>
                    )}
                    {mintDurationMs !== null && (
                      <p className="mt-2 font-post-mono text-[11px] font-bold tabular-nums text-muted-foreground">
                        {(mintDurationMs / 1000).toFixed(2)} seconds
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleCancel}
                    className={`${PRIMARY_CTA} min-w-[180px]`}
                  >
                    <span className={PRIMARY_CTA_HOVER_OVERLAY} />
                    <span className="relative">Done</span>
                  </button>
                </motion.div>
              ) : (
                <motion.div
                  key="form-actions"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3 pt-1"
                >
                  {isWalletReady && (
                    <div className="vzn-liquid-glass-inset flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
                            isInstantMintEnabled
                              ? 'border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'border-foreground/10 bg-foreground/[0.04] text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]'
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground">
                            1-tap mint
                          </div>
                          <p className="truncate text-[11px] text-muted-foreground">
                            Skip this modal next time · toggle anytime in Basket
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isInstantMintEnabled}
                        aria-label="Enable 1-tap mint"
                        onClick={() => setInstantMint(!isInstantMintEnabled, contractSats)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${
                          isInstantMintEnabled
                            ? 'border-amber-500/60 bg-amber-500/80 dark:border-amber-400/60 dark:bg-amber-400/80'
                            : 'border-foreground/15 bg-foreground/10 dark:border-white/15 dark:bg-white/10'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                            isInstantMintEnabled ? 'translate-x-5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-[2fr_3fr] gap-2.5">
                    <button
                      type="button"
                      onClick={handleCancel}
                      autoFocus
                      className={`${GHOST_PILL} w-full`}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmClick}
                      disabled={confirmDisabled}
                      className={`${PRIMARY_CTA} w-full`}
                    >
                      <span className={PRIMARY_CTA_HOVER_OVERLAY} />
                      <span className="relative flex items-center justify-center gap-2">
                        <span>Send It</span>
                        {isContractConfigLoading && (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden />
                        )}
                      </span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};
