'use client'

import { Loader2, RefreshCw } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'

export default function BasketTokensTab({
  isFetchingVznBalance,
  fetchVznBalance,
  vznBalance,
}: {
  isFetchingVznBalance: boolean
  fetchVznBalance: () => void
  vznBalance: number
}) {
  const { data } = useNetworkStats()
  const ticker = formatTokenTicker(data?.symbol ?? 'VZN')

  return (
    <LiquidGlassCard className="rounded-3xl p-4 sm:p-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className="w-16 h-16 flex shrink-0 items-center justify-center">
            <ThinkingOrb
              state="searching"
              size={64}
              speed={0.7}
              aria-label="Vision"
            />
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className="font-nordwand text-lg font-bold tracking-tight text-foreground">Vision</h3>
            <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">({ticker})</span>
          </div>
        </div>
        <div
          className="text-right cursor-pointer group"
          onClick={!isFetchingVznBalance ? fetchVznBalance : undefined}
          title={`Click to refresh ${ticker} balance`}
        >
          <div className="flex items-center space-x-2">
            <p className="text-xl sm:text-2xl font-normal text-foreground font-bitcount">
              {isFetchingVznBalance ? '...' : vznBalance.toLocaleString()}
            </p>
            {isFetchingVznBalance ? (
              <Loader2 className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400" />
            ) : (
              <RefreshCw className="h-3 w-3 text-muted-foreground group-hover:text-amber-500 dark:group-hover:text-amber-300 transition-colors" />
            )}
          </div>
        </div>
      </div>
    </LiquidGlassCard>
  )
}
