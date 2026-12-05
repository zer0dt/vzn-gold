import { PostSkeleton } from "@/app/components/PostSkeleton"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { Skeleton } from "@/app/components/ui/skeleton"

export function ProfileSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading profile">
      <span className="sr-only">Loading profile…</span>

      {/* Profile Info Card — mirrors UserProfileClient */}
      <LiquidGlassCard interactive={false} className="rounded-3xl pt-4 pb-3">
        {/* Cover Banner */}
        <div className="px-4">
          <div
            className="vzn-liquid-glass-inset relative h-48 w-full overflow-hidden rounded-2xl"
            style={{
              background:
                'linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(245,158,11,0.06) 50%, rgba(245,158,11,0.02) 100%)',
            }}
          >
            <Skeleton className="h-full w-full rounded-2xl" />
          </div>
        </div>

        {/* Profile Details */}
        <div className="px-6 sm:px-6">
          <div className="relative -mt-16">
            <div className="flex items-end justify-between gap-4">
              {/* Avatar — matches h-32 w-32 ring-4 in UserProfileClient */}
              <div className="h-32 w-32 overflow-hidden rounded-full bg-muted ring-4 ring-white/80 dark:ring-black/60 shadow-[0_12px_32px_-12px_rgba(245,158,11,0.35)]">
                <Skeleton className="h-full w-full rounded-full" />
              </div>
            </div>

            {/* Username, Verified badge, BAP ID, Bio, Join Date */}
            <div className="mt-3">
              <div className="flex items-center gap-2">
                <Skeleton className="h-6 w-40 rounded-full" />
                <Skeleton className="h-4 w-4 rounded-full" />
              </div>
              <Skeleton className="mt-2 h-3 w-32 rounded-full" />
              <div className="mt-3 space-y-2">
                <Skeleton className="h-3.5 w-[85%] max-w-md rounded-full" />
                <Skeleton className="h-3.5 w-[55%] max-w-xs rounded-full" />
              </div>
              <div className="mt-3.5 pb-2">
                <Skeleton className="h-2.5 w-28 rounded-full" />
              </div>
            </div>
          </div>
        </div>
      </LiquidGlassCard>

      {/* Floating Liquid Glass Tabs + Feed Skeleton — mirrors ProfileFeed */}
      <div className="mx-auto max-w-2xl">
        <div className="px-3 py-3 sm:px-4">
          <LiquidGlassCard
            interactive={false}
            className="mx-auto w-full max-w-[420px] rounded-full p-1"
          >
            <div role="tablist" aria-hidden className="grid w-full grid-cols-2">
              <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active inline-flex select-none items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800 dark:text-amber-200">
                New
              </span>
              <span className="inline-flex select-none items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                Top
              </span>
            </div>
          </LiquidGlassCard>
        </div>

        <div className="pb-8">
          <LiquidGlassCard interactive={false} className="rounded-3xl">
            <div className="divide-y divide-foreground/10 dark:divide-white/10">
              {Array.from({ length: 5 }).map((_, i) => (
                <PostSkeleton key={i} delayMs={i * 100} />
              ))}
            </div>
          </LiquidGlassCard>
        </div>
      </div>
    </div>
  )
}
