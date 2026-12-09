"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Zap } from "lucide-react";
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
  mintReadySats?: number;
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
    mintReadySats,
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
  const displayUtxoCount =
    typeof mintReadyUtxoCount === "number" ? mintReadyUtxoCount : fundingUtxoCount;
  const displaySats =
    typeof mintReadySats === "number" ? mintReadySats : walletBalance;
  const usd = formatBasketUsd(calculateUSDValue(displaySats));

  return (
    <div className="w-full space-y-3">
      <LiquidGlassCard className="w-full rounded-3xl p-5 sm:p-6">
        <Link
          href="/basket/details"
          onClick={(e) => e.stopPropagation()}
          aria-label="Basket details"
          title="Basket details"
          className="group absolute -top-1 -right-1 inline-flex items-center gap-0.5 rounded-full px-2 py-1 font-mono text-[10px] leading-[15px] uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
        >
          <span>Details</span>
          <ArrowUpRight
            className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
            aria-hidden="true"
          />
        </Link>

        <div className="space-y-4">
          <div className="text-center">
            <p className="font-mono text-[10px] leading-[15px] uppercase tracking-[0.14em] text-muted-foreground">
              Mint-ready
            </p>
            <div className="mt-1 flex h-7 sm:h-8 items-center justify-center gap-1.5">
              {isFetchingBalance ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading mint-ready UTXOs"
                  className="flex items-center justify-center gap-1.5"
                >
                  <span className="sr-only">Loading mint-ready UTXOs…</span>
                  <Skeleton className="h-6 sm:h-7 w-14 rounded-full" />
                  <Skeleton className="h-3.5 w-12 rounded-full" />
                </div>
              ) : (
                <div className="flex items-baseline justify-center gap-1.5">
                  <span className="font-mono text-2xl sm:text-[28px] font-bold leading-none tabular-nums text-foreground">
                    {displayUtxoCount.toLocaleString("en-US")}
                  </span>
                  <span className="font-mono text-xs sm:text-sm font-normal leading-none tracking-[0.06em] text-muted-foreground">
                    {displayUtxoCount === 1 ? "UTXO" : "UTXOs"}
                  </span>
                </div>
              )}
            </div>

            <div className="mt-1.5 flex h-5 items-center justify-center">
              {isFetchingBalance ? (
                <Skeleton className="h-3.5 w-24 rounded-full" />
              ) : (
                <button
                  type="button"
                  onClick={() => setShowFiat((prev) => !prev)}
                  aria-pressed={showFiat}
                  aria-label={
                    showFiat
                      ? `Showing ${usd.exact} USD. Switch to satoshis`
                      : `Showing ${displaySats.toLocaleString("en-US")} sats. Switch to USD`
                  }
                  title={
                    showFiat
                      ? `${displaySats.toLocaleString("en-US")} sats — click to show sats`
                      : `${usd.exact} — click to show USD`
                  }
                  className="inline-flex cursor-pointer items-baseline justify-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-xs sm:text-[13px] leading-none tabular-nums text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
                >
                  {showFiat ? (
                    <>
                      <span>{usd.exact}</span>
                      <span className="text-[11px] tracking-[0.06em] opacity-80">
                        USD
                      </span>
                    </>
                  ) : (
                    <>
                      <span>{displaySats.toLocaleString("en-US")}</span>
                      <span className="text-[11px] tracking-[0.06em] opacity-80">
                        sats
                      </span>
                    </>
                  )}
                </button>
              )}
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
