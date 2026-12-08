"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Zap } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";
import { Skeleton } from "@/app/components/ui/skeleton";
import { useInstantMint } from "@/app/hooks/use-instant-mint";
import { useVznContractConfig } from "@/app/hooks/use-vzn-contract-config";
import { formatBasketUsd } from "../format-fiat";

type UnconfirmedTx = { txid: string; value: number };

export type BasketDetailsTabProps = {
  isFetchingBalance: boolean;
  fetchDetailedBalance: () => void | Promise<void>;
  walletBalance: number;
  calculateUSDValue: (sats: number) => string | number;
  confirmedBalance: number;
  unconfirmedTxs: UnconfirmedTx[];
  fundingUtxoCount?: number;
  mintReadyUtxoCount?: number;
  changeUtxoCount?: number;
  isUpdatingProfile: boolean;
  isSending: boolean;
  setIsSendDialogOpen: (open: boolean) => void;
  setIsPrepareMintDialogOpen: (open: boolean) => void;
  setIsSweepDialogOpen?: (open: boolean) => void;
};

export default function BasketDetailsTab(props: BasketDetailsTabProps) {
  const {
    isFetchingBalance,
    walletBalance,
    calculateUSDValue,
    fundingUtxoCount = 0,
    mintReadyUtxoCount,
    isUpdatingProfile,
    isSending,
    setIsPrepareMintDialogOpen,
    setIsSweepDialogOpen,
  } = props;
  const [showFiat, setShowFiat] = useState(false);
  const canPrepareMintUtxos = true;
  const canSweepFunding = walletBalance > 0 && Boolean(setIsSweepDialogOpen);
  const { isInstantMintEnabled, setInstantMint } = useInstantMint();
  const { contractSats } = useVznContractConfig(true);
  const usd = formatBasketUsd(calculateUSDValue(walletBalance));
  const utxoStatusLabel =
    typeof mintReadyUtxoCount === "number"
      ? `${mintReadyUtxoCount} mint-ready ${mintReadyUtxoCount === 1 ? "UTXO" : "UTXOs"}`
      : `${fundingUtxoCount} ${fundingUtxoCount === 1 ? "UTXO" : "UTXOs"}`;

  return (
    <div className="w-full space-y-3">
      <LiquidGlassCard className="w-full rounded-3xl p-5 sm:p-6">
        <div className="space-y-4">
          <div className="text-center">
            <p className="font-mono text-[10px] leading-[15px] uppercase tracking-[0.14em] text-muted-foreground">
              Basket balance
            </p>
            <div className="mt-1 flex h-7 sm:h-8 items-center justify-center gap-1.5">
              {isFetchingBalance ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading basket balance"
                  className="flex items-center justify-center gap-1.5"
                >
                  <span className="sr-only">Loading basket balance…</span>
                  <Skeleton className="h-6 sm:h-7 w-28 rounded-full" />
                  <Skeleton className="h-3.5 w-8 rounded-full" />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowFiat((prev) => !prev)}
                  aria-pressed={showFiat}
                  aria-label={
                    showFiat
                      ? `Showing ${usd.exact} USD. Switch to satoshis`
                      : `Showing ${walletBalance.toLocaleString("en-US")} sats. Switch to USD`
                  }
                  title={
                    showFiat
                      ? `${walletBalance.toLocaleString("en-US")} sats — click to show sats`
                      : `${usd.exact} — click to show USD`
                  }
                  className="flex cursor-pointer items-baseline justify-center gap-1.5 rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
                >
                  {showFiat ? (
                    <>
                      <span className="font-mono text-2xl sm:text-[28px] font-bold leading-none tabular-nums text-foreground">
                        {usd.exact}
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-normal leading-none tracking-[0.06em] text-muted-foreground">
                        USD
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="font-mono text-2xl sm:text-[28px] font-bold leading-none tabular-nums text-foreground">
                        {walletBalance.toLocaleString("en-US")}
                      </span>
                      <span className="font-mono text-xs sm:text-sm font-normal leading-none tracking-[0.06em] text-muted-foreground">
                        sats
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="mt-3 flex justify-center">
              <Link
                href="/basket/details"
                onClick={(e) => e.stopPropagation()}
                className="vzn-liquid-glass-btn group inline-flex h-7 items-center gap-1.5 rounded-full px-3.5 text-xs text-foreground/85 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
              >
                {isFetchingBalance ? (
                  <Skeleton className="h-3 w-28 rounded-full" />
                ) : (
                  <span className="font-mono leading-4 tabular-nums">
                    {utxoStatusLabel}
                  </span>
                )}
                <span aria-hidden="true" className="text-muted-foreground">
                  ·
                </span>
                <span className="font-sans font-medium leading-4">Inspect</span>
                <ArrowRight
                  className="h-3 w-3 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-foreground"
                  aria-hidden="true"
                />
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 pt-0.5">
            <Button
              variant="outline"
              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active w-full rounded-full font-sans text-xs sm:text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0"
              onClick={() => setIsPrepareMintDialogOpen(true)}
              disabled={isUpdatingProfile || isFetchingBalance || isSending || !canPrepareMintUtxos}
              title="Prepare mint UTXOs — move BSV from your BRC-100 wallet to this basket for lock-like mints"
            >
              Prepare UTXOs
            </Button>
            <Button
              variant="outline"
              className="vzn-liquid-glass-btn w-full rounded-full font-sans text-xs sm:text-sm font-medium text-foreground/80 hover:text-foreground focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0"
              onClick={() => setIsSweepDialogOpen?.(true)}
              disabled={isUpdatingProfile || isFetchingBalance || isSending || !canSweepFunding}
              title="Return prepared mint funding to your BRC-100 wallet"
            >
              Sweep to Wallet
            </Button>
          </div>
        </div>
      </LiquidGlassCard>

      <LiquidGlassCard className="w-full rounded-3xl px-4 py-3.5 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition-colors ${isInstantMintEnabled
                  ? "border-amber-500/35 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-foreground/10 bg-foreground/[0.04] text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]"
                }`}
            >
              <Zap className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-semibold leading-[18px] text-foreground">
                1-tap mint
              </div>
              <p className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground">
                Skip lock-like confirmation
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isInstantMintEnabled}
            aria-label="Toggle 1-tap mint"
            onClick={() => setInstantMint(!isInstantMintEnabled, contractSats)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${isInstantMintEnabled
                ? "border-amber-500/60 bg-amber-500/80 dark:border-amber-400/60 dark:bg-amber-400/80"
                : "border-foreground/15 bg-foreground/10 dark:border-white/15 dark:bg-white/10"
              }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${isInstantMintEnabled ? "translate-x-5" : "translate-x-0.5"
                }`}
            />
          </button>
        </div>
      </LiquidGlassCard>
    </div>
  );
}
