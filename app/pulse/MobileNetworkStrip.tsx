'use client'

import { Loader2 } from 'lucide-react'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useBSVPrice } from '@/app/hooks/use-bsv-price'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { formatCompactSupply } from '@/app/lib/formatCompactSupply'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'

interface MobileNetworkStripProps {
  blockHeight: number
}

export function MobileNetworkStrip({ blockHeight }: MobileNetworkStripProps) {
  const { bsvPrice, isLoading: isPriceLoading } = useBSVPrice()
  const { data: networkStats, isLoading: isNetworkStatsLoading } = useNetworkStats({
    refreshOnMount: false,
  })
  const tokenTicker = networkStats ? formatTokenTicker(networkStats.symbol) : ''

  return (
    <div className="xl:hidden">
      <LiquidGlassCard className="rounded-2xl px-3.5 py-2.5">
        <div className="space-y-2 font-mono tabular-nums">
          {/* Supply row with label, ticker, and % minted */}
          <div>
            <div className="flex items-baseline justify-between gap-2 text-[11px]">
              <div className="flex items-baseline gap-1.5 min-w-0">
                <span className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground/80 shrink-0">
                  supply
                </span>
                {isNetworkStatsLoading || !networkStats ? (
                  <Loader2 className="h-3 w-3 animate-spin text-amber-500/80" />
                ) : (
                  <span className="font-semibold text-foreground truncate">
                    {formatCompactSupply(networkStats.mintedTokens)} /{' '}
                    {formatCompactSupply(networkStats.totalTokens)}
                    {tokenTicker ? ` ${tokenTicker}` : ''}
                  </span>
                )}
              </div>
              {networkStats && (
                <span className="shrink-0 text-[10px] text-muted-foreground whitespace-nowrap">
                  {networkStats.mintedPercentage.toFixed(2)}% minted
                </span>
              )}
            </div>

            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-foreground/[0.08] dark:bg-white/[0.08]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 transition-[width] duration-500"
                style={{
                  width: `${networkStats ? Math.min(networkStats.mintedPercentage, 100) : 0}%`,
                }}
              />
            </div>
          </div>

          {/* Block height + sat price row */}
          <div className="flex items-center justify-between gap-2 border-t border-foreground/[0.06] pt-1.5 text-[11px] dark:border-white/[0.06]">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground/80 shrink-0">
                block
              </span>
              {blockHeight ? (
                <span className="text-foreground whitespace-nowrap">
                  {blockHeight.toLocaleString()}
                </span>
              ) : (
                <Loader2 className="h-3 w-3 animate-spin text-emerald-500/80" />
              )}
            </div>

            <div className="flex items-baseline gap-1.5 min-w-0">
              <span className="text-[9px] uppercase tracking-[0.12em] text-muted-foreground/80 shrink-0">
                sat price
              </span>
              {!isPriceLoading && bsvPrice ? (
                <span className="text-foreground whitespace-nowrap">
                  ${(bsvPrice / 100000000).toFixed(8)}
                </span>
              ) : (
                <Loader2 className="h-3 w-3 animate-spin text-amber-500/80" />
              )}
            </div>
          </div>
        </div>
      </LiquidGlassCard>
    </div>
  )
}
