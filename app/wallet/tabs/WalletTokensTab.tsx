'use client'

import { Loader2, RefreshCw } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'

export default function WalletTokensTab({
  isFetchingVznBalance,
  fetchVznBalance,
  vznBalance,
  onTradeClick,
}: {
  isFetchingVznBalance: boolean
  fetchVznBalance: () => void
  vznBalance: number
  onTradeClick: () => void
}) {
  const { data } = useNetworkStats()
  const ticker = formatTokenTicker(data?.symbol ?? 'VZN')

  return (
    <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card/95 backdrop-blur p-4 shadow-sm dark:shadow-[0_0_0_1px_rgba(245,158,11,0.08)]">
      <div className="flex items-center justify-between">
        <div
          className="flex items-center space-x-3 group cursor-pointer"
          onClick={onTradeClick}
        >
          <div className="w-16 h-16 flex shrink-0 items-center justify-center">
            <ThinkingOrb
              state="searching"
              size={64}
              speed={0.7}
              aria-label="Vision"
            />
          </div>
          <div className="flex items-baseline gap-1.5">
            <h3 className="font-nordwand text-lg font-bold tracking-tight text-foreground group-hover:underline">Vision</h3>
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
    </div>
  )
}
