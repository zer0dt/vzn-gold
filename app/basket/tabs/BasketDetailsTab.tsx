"use client";

import Link from "next/link";
import { Loader2, Zap } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";
import { useInstantMint } from "@/app/hooks/use-instant-mint";
import { useVznContractConfig } from "@/app/hooks/use-vzn-contract-config";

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
  const canPrepareMintUtxos = true;
  const canSweepFunding = walletBalance > 0 && Boolean(setIsSweepDialogOpen);
  const { isInstantMintEnabled, setInstantMint } = useInstantMint();
  const { contractSats } = useVznContractConfig(true);

  return (
    <LiquidGlassCard className="w-full rounded-3xl p-6">
      <div className="space-y-4">
        <div className="text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Basket balance
          </p>
          <div className="flex items-center justify-center mt-1">
            <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
              {isFetchingBalance ? (
                "..."
              ) : (
                <>
                  {walletBalance.toLocaleString("en-US")}{" "}
                  <span className="text-lg font-sans -ml-2">sats</span>
                </>
              )}
            </p>
            {isFetchingBalance ? (
              <Loader2 className="h-4 w-4 ml-2 animate-spin text-amber-500 dark:text-amber-400" />
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground font-sans">
            {isFetchingBalance ? "..." : `$${calculateUSDValue(walletBalance)} USD`}
          </p>

          <div className="mt-2.5 flex flex-col items-center gap-1">
            <span className="font-mono text-xs tabular-nums text-foreground/85">
              {isFetchingBalance
                ? "..."
                : typeof mintReadyUtxoCount === "number"
                  ? `${mintReadyUtxoCount} mint-ready ${mintReadyUtxoCount === 1 ? "UTXO" : "UTXOs"}`
                  : `${fundingUtxoCount} ${fundingUtxoCount === 1 ? "UTXO" : "UTXOs"}`}
            </span>
            <Link
              href="/basket/details"
              onClick={(e) => e.stopPropagation()}
              className="vzn-liquid-glass-btn mt-1 inline-flex items-center rounded-full px-3.5 py-1.5 font-sans text-xs font-medium text-foreground/85 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
            >
              Inspect basket
            </Link>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 pt-1">
          <Button
            variant="outline"
            className="vzn-liquid-glass-btn flex-1 rounded-full font-sans font-semibold focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
            onClick={() => setIsPrepareMintDialogOpen(true)}
            disabled={isUpdatingProfile || isFetchingBalance || isSending || !canPrepareMintUtxos}
            title="Prepare mint UTXOs — move BSV from your BRC-100 wallet to this basket for lock-like mints"
          >
            Prepare UTXOs
          </Button>
          <Button
            variant="outline"
            className="vzn-liquid-glass-btn flex-1 rounded-full font-sans font-semibold focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
            onClick={() => setIsSweepDialogOpen?.(true)}
            disabled={isUpdatingProfile || isFetchingBalance || isSending || !canSweepFunding}
            title="Return prepared mint funding to your BRC-100 wallet"
          >
            Sweep to Wallet
          </Button>
        </div>

        <div className="vzn-liquid-glass-inset flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors ${
                isInstantMintEnabled
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300"
                  : "border-foreground/10 bg-foreground/[0.04] text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]"
              }`}
            >
              <Zap className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-foreground">
                1-tap mint
              </div>
              <p className="text-[11px] text-muted-foreground">
                Skip the lock-like confirmation modal
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isInstantMintEnabled}
            aria-label="Toggle 1-tap mint"
            onClick={() => setInstantMint(!isInstantMintEnabled, contractSats)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${
              isInstantMintEnabled
                ? "border-amber-500/60 bg-amber-500/80 dark:border-amber-400/60 dark:bg-amber-400/80"
                : "border-foreground/15 bg-foreground/10 dark:border-white/15 dark:bg-white/10"
            }`}
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                isInstantMintEnabled ? "translate-x-5" : "translate-x-0.5"
              }`}
            />
          </button>
        </div>
      </div>
    </LiquidGlassCard>
  );
}
