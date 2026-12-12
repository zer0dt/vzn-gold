'use client'

import { useState, useCallback } from 'react'
import { formatUSD, formatSatsAbbreviated } from '@/app/lib/utils' // Import formatters
import { Surface } from '@/app/components/ui/surface'

interface TotalValueLockedDisplayProps {
  totalSatsLocked: number;
  bsvPrice: number;
  showUSD?: boolean;
  onToggleCurrency?: () => void;
}

export function TotalValueLockedDisplay({
  totalSatsLocked,
  bsvPrice,
  showUSD: controlledShowUSD,
  onToggleCurrency,
}: TotalValueLockedDisplayProps) {
  const [internalShowUSD, setInternalShowUSD] = useState(false);
  const showUSD = controlledShowUSD ?? internalShowUSD;

  const toggleDisplay = useCallback(() => {
    if (onToggleCurrency) {
      onToggleCurrency();
    } else {
      setInternalShowUSD(prev => !prev);
    }
  }, [onToggleCurrency]);

  return (
    <Surface
      role="button"
      tabIndex={0}
      onClick={toggleDisplay}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          toggleDisplay()
        }
      }}
      className="group mb-6 cursor-pointer rounded-3xl p-8 text-center transition-transform duration-300 hover:-translate-y-[1px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
    >
      <span className="mb-2 block font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
        Total Value Locked
      </span>
      <div
        className={`text-4xl font-normal tracking-tight tabular-nums ${
          showUSD
            ? 'font-sans text-emerald-700 dark:text-emerald-400'
            : 'font-bitcount text-black dark:text-primary'
        }`}
      >
        {/* Conditionally render Sats or USD */}
        {showUSD
          ? formatUSD(totalSatsLocked, bsvPrice)
          : `${formatSatsAbbreviated(totalSatsLocked)} sats`}
      </div>
      <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
        Click to toggle currency
      </div>
    </Surface>
  );
} 