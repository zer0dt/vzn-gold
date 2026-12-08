'use client'

import React from "react"
import Link from "next/link"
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
      {/* Network info section - Liquid Glass card (links to /pulse) */}
      <Link
        href="/pulse"
        aria-label="View VZN Pulse"
        className="block rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
      >
        <LiquidGlassCard className="cursor-pointer rounded-3xl p-2.5">

        <div className="grid grid-cols-2 gap-2.5">
          {/* Supply */}
          <div className="vzn-liquid-glass-inset col-span-2 flex flex-col rounded-2xl px-3.5 py-2.5">
            <div className="flex items-center justify-center mb-1">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Supply</span>
            </div>
            {isMintedSupplyLoading && data === null ? (
              <div className="flex items-center justify-center h-10">
                <Loader2 className="h-4 w-4 animate-spin text-amber-500/80" />
              </div>
            ) : data ? (
              <>
                <span className="text-sm font-mono tabular-nums text-center text-foreground">
                  {formatCompactSupply(data.mintedTokens)} / {formatCompactSupply(data.totalTokens)}
                  {tokenTicker ? ` ${tokenTicker}` : ''}
                </span>
                <span className="mt-0.5 text-center font-mono tabular-nums text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {data.mintedPercentage.toFixed(2)}% minted
                </span>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full border border-white/50 dark:border-white/10 bg-foreground/[0.08] dark:bg-black/35 backdrop-blur-sm">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-500"
                    style={{ width: `${Math.min(data.mintedPercentage, 100)}%` }}
                  />
                </div>
              </>
            ) : null}
          </div>

          {/* Block Height */}
          <div className="vzn-liquid-glass-inset flex flex-col justify-center rounded-2xl px-3 py-2.5">
            <div className="flex items-center justify-center mb-1">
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
          <div className="vzn-liquid-glass-inset flex flex-col justify-center rounded-2xl px-3 py-2.5">
            <div className="flex items-center justify-center mb-1">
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
      </Link>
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