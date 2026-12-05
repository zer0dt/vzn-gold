"use client";

import Link from "next/link";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";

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
              className="inline-flex items-center gap-1 rounded-full border border-foreground/[0.08] bg-white/45 px-3 py-1 text-xs text-muted-foreground hover:text-amber-700 hover:border-amber-400/40 dark:border-white/[0.08] dark:bg-white/[0.05] dark:hover:text-amber-300 transition-colors"
            >
              <span>Inspect basket</span>
              <ArrowUpRight className="h-3 w-3" />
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
      </div>
    </LiquidGlassCard>
  );
}
