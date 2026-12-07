'use client'

import { useCallback, useState } from 'react'
import type { LockLeaderboardEntry } from '@/app/lib/overlay/lock-likes'
import { TotalValueLockedDisplay } from './TotalValueLockedDisplay'
import LeaderboardList from './LeaderboardList'

interface LeaderboardContentProps {
  totalSatsLocked: number
  rankedProfiles: LockLeaderboardEntry[]
  bsvPrice: number
}

export function LeaderboardContent({
  totalSatsLocked,
  rankedProfiles,
  bsvPrice,
}: LeaderboardContentProps) {
  const [showUSD, setShowUSD] = useState(false)

  const toggleCurrency = useCallback(() => {
    setShowUSD((prev) => !prev)
  }, [])

  return (
    <div className="space-y-4">
      <TotalValueLockedDisplay
        totalSatsLocked={totalSatsLocked}
        bsvPrice={bsvPrice}
        showUSD={showUSD}
        onToggleCurrency={toggleCurrency}
      />

      <LeaderboardList
        rankedProfiles={rankedProfiles}
        bsvPrice={bsvPrice}
        showUSD={showUSD}
        onToggleCurrency={toggleCurrency}
      />
    </div>
  )
}
