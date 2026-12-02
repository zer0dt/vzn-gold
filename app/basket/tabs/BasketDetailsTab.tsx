"use client";

import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";
import { wocTxUrl } from "@/app/lib/explorer";
import { formatShortTxid } from "@/app/lib/utils";

type UnconfirmedTx = { txid: string; value: number };

export type BasketDetailsTabProps = {
  isFetchingBalance: boolean;
  fetchDetailedBalance: () => void | Promise<void>;
  walletBalance: number;
  calculateUSDValue: (sats: number) => string | number;
  confirmedBalance: number;
  unconfirmedTxs: UnconfirmedTx[];
  isUpdatingProfile: boolean;
  isSending: boolean;
  setIsSendDialogOpen: (open: boolean) => void;
  setIsPrepareMintDialogOpen: (open: boolean) => void;
  setIsSweepDialogOpen?: (open: boolean) => void;
};

export default function BasketDetailsTab(props: BasketDetailsTabProps) {
  const {
    isFetchingBalance,
    fetchDetailedBalance,
    walletBalance,
    calculateUSDValue,
    confirmedBalance,
    unconfirmedTxs,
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
        <div
          className="text-center cursor-pointer group"
          onClick={!isFetchingBalance ? fetchDetailedBalance : undefined}
          title="Click to refresh balance with confirmation details"
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Basket balance
          </p>
          <div className="flex items-center justify-center mt-1">
            <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
              {walletBalance.toLocaleString("en-US")}{" "}
              <span className="text-lg font-sans -ml-2">sats</span>
            </p>
            {isFetchingBalance ? (
              <Loader2 className="h-5 w-5 ml-2 animate-spin text-amber-500 dark:text-amber-400" />
            ) : (
              <RefreshCw className="h-4 w-4 ml-2 text-muted-foreground group-hover:text-amber-500 dark:group-hover:text-amber-300 transition-colors" />
            )}
          </div>
          <p className="text-sm text-muted-foreground font-sans">
            ${calculateUSDValue(walletBalance)} USD
          </p>

          <div className="vzn-liquid-glass-inset mt-4 rounded-2xl p-3.5">
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div className="text-center">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Confirmed</p>
                <p className="font-mono font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1">
                  {confirmedBalance.toLocaleString()} sats
                </p>
                <p className="text-muted-foreground text-xs">
                  ${calculateUSDValue(confirmedBalance)}
                </p>
              </div>
              <div className="text-center border-l border-foreground/10 dark:border-white/10 pl-4">
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Unconfirmed
                </p>
                <p className="font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums mt-1">
                  {(() => {
                    const uniqueTxs = unconfirmedTxs.filter(
                      (tx, index: number, arr: UnconfirmedTx[]) =>
                        arr.findIndex((t) => t.txid === tx.txid) === index,
                    );
                    return `${uniqueTxs.length} ${uniqueTxs.length === 1 ? "transaction" : "transactions"}`;
                  })()}
                </p>
                {unconfirmedTxs.length > 0 && (
                  <div className="text-muted-foreground text-xs space-y-1 mt-1">
                    {(() => {
                      const uniqueTxs = unconfirmedTxs.filter(
                        (tx, index: number, arr: UnconfirmedTx[]) =>
                          arr.findIndex((t) => t.txid === tx.txid) === index,
                      );
                      return uniqueTxs.slice(0, 3).map((tx) => (
                        <div key={tx.txid}>
                          <a
                            href={wocTxUrl(tx.txid)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                          >
                            {formatShortTxid(tx.txid, {
                              headChars: 8,
                              tailChars: 8,
                            })}
                          </a>
                        </div>
                      ));
                    })()}
                    {(() => {
                      const uniqueTxs = unconfirmedTxs.filter(
                        (tx, index: number, arr: UnconfirmedTx[]) =>
                          arr.findIndex((t) => t.txid === tx.txid) === index,
                      );
                      return (
                        uniqueTxs.length > 3 && (
                          <div className="text-xs text-muted-foreground">
                            +{uniqueTxs.length - 3} more
                          </div>
                        )
                      );
                    })()}
                  </div>
                )}
                {unconfirmedTxs.length === 0 && (
                  <p className="text-muted-foreground text-xs">None</p>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 pt-1">
          <div className="relative flex-1">
            <Button
              variant="outline"
              className="vzn-liquid-glass-btn w-full rounded-full font-sans font-semibold focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
              onClick={() => setIsPrepareMintDialogOpen(true)}
              disabled={isUpdatingProfile || isFetchingBalance || isSending || !canPrepareMintUtxos}
              title="Prepare mint UTXOs first — move BSV from your BRC-100 wallet to this basket for lock-like mints"
            >
              Prepare UTXOs
            </Button>
            <span
              aria-hidden
              title="Prepare mint UTXOs first"
              className="pointer-events-none absolute -right-1 -top-1.5 z-20 inline-flex h-5 w-5 items-center justify-center rounded-full border border-amber-500/60 bg-amber-400 text-amber-950 shadow-[0_2px_8px_rgba(245,158,11,0.55)]"
            >
              <AlertTriangle className="h-3 w-3 stroke-[2.5]" />
            </span>
          </div>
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
