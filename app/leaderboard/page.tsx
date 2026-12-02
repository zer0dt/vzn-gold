import { unstable_cache } from 'next/cache'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { loadLockLeaderboard } from '@/app/lib/overlay/lock-likes'
import { Suspense } from 'react'
import { Loader2, ArrowLeft } from "lucide-react"
import { TotalValueLockedDisplay } from './TotalValueLockedDisplay'
import BackButton from '@/app/components/BackButton'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import LeaderboardList from './LeaderboardList'

export const dynamic = 'force-dynamic'

const getCachedBsvPrice = unstable_cache(
  async (): Promise<number> => {
    const priceResponse = await fetch('https://api.whatsonchain.com/v1/bsv/main/exchangerate', {
      cache: 'no-store',
    })
    if (!priceResponse.ok) {
      console.error("Failed to fetch BSV price:", priceResponse.statusText)
      throw new Error("Failed to fetch BSV price")
    }
    const priceData = await priceResponse.json()
    return parseFloat(priceData.rate)
  },
  ['vzn-bsv-price'],
  { revalidate: 60, tags: ['bsv-price'] }
)

async function getLeaderboardData() {
  const [bsvPrice, blockHeight] = await Promise.all([
    getCachedBsvPrice(),
    getCachedBlockHeight(),
  ])

  // Lock-likes come from the bsv21 overlay; locker names and avatars from the bsocial overlay.
  const { entries, totalSatsLocked } = await loadLockLeaderboard(blockHeight)
  return { rankedProfiles: entries, bsvPrice, totalSatsLocked }
}

// Rendered on request inside Suspense so new locks show up immediately;
// exchange rate and block height use shared incremental cache.
async function LeaderboardDisplay() {
  const { rankedProfiles, bsvPrice, totalSatsLocked } = await getLeaderboardData();

  return (
    <div className="space-y-4">
      <TotalValueLockedDisplay
        totalSatsLocked={totalSatsLocked}
        bsvPrice={bsvPrice}
      />

      <LeaderboardList
        rankedProfiles={rankedProfiles}
        bsvPrice={bsvPrice}
      />
    </div>
  );
}

export default async function LeaderboardPage() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      {/* Header with Back Button */}
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <h1 className="sr-only">Leaderboard</h1>
      </div>
      
      <Suspense fallback={
        <LiquidGlassCard interactive={false} className="rounded-3xl p-12">
          <div className="flex flex-col items-center justify-center min-h-[220px] gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400" />
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Loading leaderboard…</p>
          </div>
        </LiquidGlassCard>
      }>
        <LeaderboardDisplay />
      </Suspense>
    </div>
  )
}

