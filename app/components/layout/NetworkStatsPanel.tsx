'use client'

import React from "react"
import { Loader2 } from "lucide-react"
import { useBlockHeightContext } from "@/app/contexts/BlockHeightContext"
import { useBSVPrice } from "@/app/hooks/use-bsv-price"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { formatCompactSupply } from "@/app/lib/formatCompactSupply"
import { formatTokenTicker } from "@/app/lib/formatTokenTicker"
import { useNetworkStats } from "@/app/hooks/use-network-stats"
import { pollMinterHeadNow } from "@/app/hooks/useMinterStream"

// Wrap the panel content in a separate component
function NetworkStatsPanelContent() {
  const { blockHeight } = useBlockHeightContext();
  const { bsvPrice, isLoading: isPriceLoading } = useBSVPrice();
  const {
    data,
    isLoading: isMintedSupplyLoading,
  } = useNetworkStats({ refreshOnMount: false });

  React.useEffect(() => {
    const checkHeadWhenVisible = () => {
      if (document.visibilityState === 'visible') {
        void pollMinterHeadNow();
      }
    };
    window.addEventListener('focus', checkHeadWhenVisible);
    document.addEventListener('visibilitychange', checkHeadWhenVisible);

    return () => {
      window.removeEventListener('focus', checkHeadWhenVisible);
      document.removeEventListener('visibilitychange', checkHeadWhenVisible);
    };
  }, []);

  const tokenTicker = data ? formatTokenTicker(data.symbol) : '';
  
  return (
    <div className="sticky top-28 max-h-[calc(100vh-8rem)] overflow-y-auto pb-12">
      {/* Network info section - Liquid Glass card */}
      <LiquidGlassCard className="rounded-3xl">

        <div className="grid grid-cols-2 gap-0.5 p-1">
          {/* Block Height */}
          <div className="flex flex-col p-3 rounded-2xl">
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500/80 shadow-[0_0_8px_rgba(16,185,129,0.5)] animate-pulse" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Block Height</span>
            </div>
            {blockHeight ? (
              <span className="text-sm font-mono tabular-nums text-center text-foreground">
                {blockHeight.toLocaleString()}
              </span>
            ) : (
              <div className="flex items-center justify-center h-6">
                <Loader2 className="h-4 w-4 animate-spin text-emerald-500/80" />
              </div>
            )}
          </div>

          {/* Satoshi Price */}
          <div className="flex flex-col p-3 rounded-2xl">
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400/90 shadow-[0_0_8px_rgba(245,158,11,0.55)] animate-pulse" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">sat price</span>
            </div>
            {bsvPrice ? (
              <span className="text-sm font-mono tabular-nums text-center text-foreground">
                ${(bsvPrice / 100000000).toFixed(8)}
              </span>
            ) : (
              <div className="flex items-center justify-center h-6">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500/80" />
              </div>
            )}
          </div>

          <div className="col-span-2 flex flex-col px-3 pb-3 pt-1 rounded-2xl">
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-amber-400/90 shadow-[0_0_8px_rgba(245,158,11,0.55)] animate-pulse" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Minted Supply</span>
            </div>
            {isMintedSupplyLoading && data === null ? (
              <div className="flex items-center justify-center h-12">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500/80" />
              </div>
            ) : data ? (
              <>
                <span className="text-sm font-mono tabular-nums text-center text-foreground">
                  {formatCompactSupply(data.mintedTokens)} / {formatCompactSupply(data.totalTokens)}
                  {tokenTicker ? ` ${tokenTicker}` : ''}
                </span>
                <span className="mt-1 text-center font-mono tabular-nums text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {data.mintedPercentage.toFixed(2)}% minted
                </span>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full border border-white/50 dark:border-white/10 bg-foreground/[0.08] dark:bg-black/35 backdrop-blur-sm">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-500"
                    style={{ width: `${Math.min(data.mintedPercentage, 100)}%` }}
                  />
                </div>
              </>
            ) : null}
          </div>

          {/* Commented out for potential future use */}
          {/* Difficulty */}
          {/* <div className="flex flex-col p-3 rounded-md hover:bg-muted/20 transition-colors">
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-500/60 shadow-[0_0_8px_rgba(59,130,246,0.4)] animate-pulse" />
              <span className="text-xs uppercase tracking-wider text-muted-foreground font-medium font-sans">Difficulty</span>
            </div>
            {difficulty ? (
              <span className="text-base font-bold pl-4 font-mono text-muted-foreground font-sans">
                {(difficulty / 1000000000).toFixed(3)} B
              </span>
            ) : (
              <div className="flex items-center justify-center h-6 pl-4">
                <Loader2 className="h-4 w-4 animate-spin text-blue-500/70" />
              </div>
            )}
          </div> */}
          
          {/* Network Hashrate */}
          {/* <div className="flex flex-col p-3 rounded-md hover:bg-muted/20 transition-colors">
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-block w-1.5 h-1.5 rounded-full bg-gray-500/60 shadow-[0_0_8px_rgba(107,114,128,0.4)] animate-pulse" />
              <span className="text-xs uppercase tracking-wider text-muted-foreground font-medium font-sans">Hashrate</span>
            </div>
            {formattedHashrate ? (
              <span className="text-base font-bold pl-4 font-mono text-muted-foreground font-sans">
                {Math.round(parseFloat(formattedHashrate.value))} {formattedHashrate.unit}
              </span>
            ) : (
              <div className="flex items-center justify-center h-6 pl-4">
                <Loader2 className="h-4 w-4 animate-spin text-gray-500/70" />
              </div>
            )}
          </div> */}
        </div>
      </LiquidGlassCard>
    </div>
  )
}

// Main component with Suspense
export default function NetworkStatsPanel() {
  return (
    <React.Suspense
      fallback={
        <LiquidGlassCard interactive={false} className="h-[220px] rounded-3xl animate-pulse" />
      }
    >
      <NetworkStatsPanelContent />
    </React.Suspense>
  )
} 