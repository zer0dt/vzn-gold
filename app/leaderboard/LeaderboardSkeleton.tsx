import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { Skeleton } from "@/app/components/ui/skeleton"

export function LeaderboardSkeleton() {
  return (
    <div
      className="space-y-4"
      role="status"
      aria-busy="true"
      aria-label="Loading leaderboard"
    >
      <span className="sr-only">Loading leaderboard…</span>

      {/* Total Value Locked card — mirrors TotalValueLockedDisplay */}
      <LiquidGlassCard
        interactive={false}
        className="mb-6 rounded-3xl p-8 text-center"
      >
        <Skeleton className="mx-auto mb-3 h-2.5 w-28 rounded-full" />
        <Skeleton className="mx-auto h-9 w-48 max-w-full rounded-full" />
        <Skeleton className="mx-auto mt-3 h-2.5 w-32 rounded-full" />
      </LiquidGlassCard>

      {/* Ranked locker rows — mirrors LeaderboardList */}
      <div className="space-y-3">
        {Array.from({ length: 7 }).map((_, index) => (
          <LiquidGlassCard
            key={index}
            interactive={false}
            className="rounded-3xl p-4"
            style={
              index
                ? ({ animationDelay: `${index * 80}ms` } as React.CSSProperties)
                : undefined
            }
          >
            <div className="flex items-center gap-4">
              {/* Avatar */}
              <Skeleton className="h-12 w-12 shrink-0 rounded-full ring-1 ring-foreground/10 dark:ring-white/15" />

              {/* Name + active locks */}
              <div className="min-w-0 flex-1">
                <Skeleton className="h-4 w-28 rounded-full sm:w-36" />
                <Skeleton className="mt-2 h-2.5 w-20 rounded-full" />
              </div>

              {/* Sats & USD columns */}
              <div className="flex items-center gap-4 md:gap-6">
                <div className="min-w-[70px] md:min-w-[100px]">
                  <Skeleton className="ml-auto h-4 w-14 rounded-full" />
                </div>

                <div className="h-8 w-px bg-foreground/10 dark:bg-white/10" />

                <div className="min-w-[60px] md:min-w-[80px]">
                  <Skeleton className="ml-auto h-4 w-12 rounded-full" />
                </div>
              </div>
            </div>
          </LiquidGlassCard>
        ))}
      </div>
    </div>
  )
}
