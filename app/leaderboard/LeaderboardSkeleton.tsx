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
      <div className="space-y-2">
        {Array.from({ length: 7 }).map((_, index) => (
          <LiquidGlassCard
            key={index}
            interactive={false}
            className="rounded-2xl px-3.5 py-2.5"
            style={
              index
                ? ({ animationDelay: `${index * 80}ms` } as React.CSSProperties)
                : undefined
            }
          >
            <div className="flex items-center gap-3">
              {/* Rank */}
              <Skeleton className="h-5 w-6 shrink-0 rounded-full" />

              {/* Avatar */}
              <Skeleton className="h-9 w-9 shrink-0 rounded-full ring-1 ring-foreground/10 dark:ring-white/15" />

              {/* Name */}
              <div className="min-w-0 flex-1">
                <Skeleton className="h-4 w-28 rounded-full sm:w-36" />
              </div>

              {/* Amount pill */}
              <Skeleton className="h-4 w-16 shrink-0 rounded-full" />
            </div>
          </LiquidGlassCard>
        ))}
      </div>
    </div>
  )
}
