import { unstable_cache } from 'next/cache'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { loadLockLeaderboard, type LockLeaderboardEntry } from '@/app/lib/overlay/lock-likes'
import { SingleFlightCache } from '@/app/lib/overlay/single-flight-cache'
import { Suspense } from 'react'
import { ArrowLeft } from "lucide-react"
import { TotalValueLockedDisplay } from './TotalValueLockedDisplay'
import BackButton from '@/app/components/BackButton'
import LeaderboardList from './LeaderboardList'
import { LeaderboardSkeleton } from './LeaderboardSkeleton'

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
  { revalidate: 300, tags: ['bsv-price'] }
)

type LeaderboardResult = {
  entries: LockLeaderboardEntry[]
  totalSatsLocked: number
}

const globalLeaderboardCache = globalThis as typeof globalThis & {
  __vznLeaderboardCache?: SingleFlightCache<LeaderboardResult>
}

function getLeaderboardCache(): SingleFlightCache<LeaderboardResult> {
  return (globalLeaderboardCache.__vznLeaderboardCache ??= new SingleFlightCache<LeaderboardResult>({
    maxEntries: 8,
    ttlMs: 10_000,
  }))
}

async function getLeaderboardData() {
  const [bsvPrice, blockHeight] = await Promise.all([
    getCachedBsvPrice(),
    getCachedBlockHeight(),
  ])

  // Lock-likes come from the bsv21 overlay; locker names and avatars from the bsocial overlay.
  const { entries, totalSatsLocked } = await getLeaderboardCache().getOrLoad(
    String(blockHeight),
    String(getOverlayCacheEpoch('locks')),
    () => loadLockLeaderboard(blockHeight)
  )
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
      
      <Suspense fallback={<LeaderboardSkeleton />}>
        <LeaderboardDisplay />
      </Suspense>
    </div>
  )
}

