import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Skeleton } from '@/app/components/ui/skeleton'

export function BasketDetailsCardSkeleton() {
  return (
    <div className="w-full space-y-3">
      <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
        <div className="space-y-4">
          <div className="text-center">
            <div className="flex h-[15px] items-center justify-center">
              <Skeleton className="h-2.5 w-24 rounded-full" />
            </div>

            <div className="mt-1 flex h-7 sm:h-8 items-center justify-center gap-1.5">
              <Skeleton className="h-6 sm:h-7 w-28 rounded-full" />
              <Skeleton className="h-3.5 w-8 rounded-full" />
            </div>

            <div className="mt-1 flex h-4 items-center justify-center">
              <Skeleton className="h-3 w-14 rounded-full" />
            </div>

            <div className="mt-3 flex justify-center">
              <Skeleton className="h-7 w-44 rounded-full" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 pt-0.5">
            <Skeleton className="h-9 w-full rounded-full" />
            <Skeleton className="h-9 w-full rounded-full" />
          </div>
        </div>
      </LiquidGlassCard>

      <LiquidGlassCard interactive={false} className="w-full rounded-3xl px-4 py-3.5 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Skeleton className="h-10 w-10 shrink-0 rounded-2xl" />
            <div className="min-w-0">
              <div className="flex h-[18px] items-center">
                <Skeleton className="h-3.5 w-20 rounded-full" />
              </div>
              <div className="mt-0.5 flex h-[15px] items-center">
                <Skeleton className="h-3 w-36 rounded-full" />
              </div>
            </div>
          </div>
          <Skeleton className="h-6 w-11 shrink-0 rounded-full" />
        </div>
      </LiquidGlassCard>
    </div>
  )
}

export function BasketCreatorRewardsCardSkeleton() {
  return (
    <LiquidGlassCard interactive={false} className="rounded-3xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 sm:gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="h-10 w-10 shrink-0 rounded-2xl" />
          <div className="min-w-0">
            <div className="flex h-7 items-center">
              <Skeleton className="h-5 w-36 rounded-full" />
            </div>
          </div>
        </div>

        <div className="flex h-6 shrink-0 items-center justify-end gap-1.5">
          <Skeleton className="h-5 sm:h-6 w-20 rounded-full" />
          <Skeleton className="h-3 w-7 rounded-full" />
        </div>
      </div>
    </LiquidGlassCard>
  )
}

export function BasketTokensCardSkeleton() {
  return (
    <LiquidGlassCard interactive={false} className="rounded-3xl p-4 sm:p-5">
      <div className="flex w-full items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
          <div className="min-w-0">
            <div className="flex h-7 items-center">
              <Skeleton className="h-5 w-28 rounded-full" />
            </div>
          </div>
        </div>

        <div className="flex h-6 shrink-0 items-center justify-end gap-1.5">
          <Skeleton className="h-5 sm:h-6 w-16 rounded-full" />
          <Skeleton className="h-3 w-8 rounded-full" />
        </div>
      </div>
    </LiquidGlassCard>
  )
}

export function BasketSkeleton({ label = 'Loading basket…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="flex flex-col items-center min-h-screen md:justify-start"
    >
      <span className="sr-only">{label}</span>
      <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-24 lg:pb-8">
        {/* Desktop back button placeholder — matches BasketClient */}
        <div className="hidden lg:flex items-center justify-between gap-3 mb-6">
          <Skeleton className="h-9 w-9 rounded-full" />
        </div>

        <div className="w-full space-y-4">
          <BasketDetailsCardSkeleton />

          <div className="space-y-3 pt-1">
            <div className="flex items-center gap-3 px-1 pt-2">
              <div className="flex h-7 items-center">
                <Skeleton className="h-5 w-24 rounded-full" />
              </div>
              <span
                aria-hidden="true"
                className="h-px flex-1 bg-gradient-to-r from-amber-500/25 via-foreground/10 to-transparent dark:from-amber-400/20 dark:via-white/10"
              />
            </div>
            <BasketCreatorRewardsCardSkeleton />
            <BasketTokensCardSkeleton />
          </div>
        </div>
      </div>
    </div>
  )
}
