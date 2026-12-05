'use client'

import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Skeleton } from '@/app/components/ui/skeleton'

export default function VaultLoadingState({
  message = 'Loading your vault...',
}: {
  message?: string
}) {
  return (
    <div
      className="relative"
      role="status"
      aria-busy="true"
      aria-label={message}
    >
      <span className="sr-only">{message}</span>

      <div className="mx-auto w-full max-w-4xl pb-4 sm:pb-8 lg:my-0">
        {/* Stat Cards — mirrors VaultContent */}
        <div className="mb-4 grid grid-cols-2 gap-2.5 sm:mb-6 sm:gap-4">
          {[0, 1].map((card) => (
            <LiquidGlassCard
              key={card}
              interactive={false}
              className="rounded-3xl p-3 sm:p-5"
            >
              <div className="flex flex-col space-y-2">
                <Skeleton className="h-3 w-28 rounded-full sm:w-36" />
                <Skeleton className="h-6 w-24 rounded-full sm:h-7 sm:w-32" />
                <Skeleton className="h-3.5 w-16 rounded-full sm:w-20" />
              </div>
            </LiquidGlassCard>
          ))}
        </div>

        {/* Locks Table — mirrors VaultContent 4-column table */}
        <LiquidGlassCard
          interactive={false}
          className="w-full overflow-hidden rounded-3xl"
        >
          {/* Header row */}
          <div className="flex h-10 items-center border-b border-foreground/10 dark:border-white/10">
            <div className="w-[31%] pl-4 pr-1.5 sm:px-4">
              <Skeleton className="h-3 w-16 rounded-full sm:w-20" />
            </div>
            <div className="w-[22%] px-1.5 sm:px-3">
              <Skeleton className="h-3 w-12 rounded-full sm:w-14" />
            </div>
            <div className="w-[27%] px-1.5 sm:px-3">
              <Skeleton className="h-3 w-16 rounded-full sm:w-20" />
            </div>
            <div className="w-[20%] pl-1.5 pr-4 sm:px-4">
              <Skeleton className="ml-auto h-3 w-10 rounded-full sm:ml-0 sm:w-16" />
            </div>
          </div>

          {/* Data rows */}
          <div className="divide-y divide-foreground/10 dark:divide-white/10">
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className="flex items-center py-2.5"
                style={
                  index
                    ? ({ animationDelay: `${index * 80}ms` } as React.CSSProperties)
                    : undefined
                }
              >
                <div className="w-[31%] pl-4 pr-1.5 sm:px-4">
                  <Skeleton className="h-3.5 w-20 rounded-full sm:w-28" />
                </div>
                <div className="w-[22%] px-1.5 sm:px-3">
                  <Skeleton className="h-3.5 w-14 rounded-full sm:w-16" />
                </div>
                <div className="w-[27%] px-1.5 sm:px-3">
                  <Skeleton className="h-3.5 w-16 rounded-full sm:w-20" />
                </div>
                <div className="w-[20%] pl-1.5 pr-4 sm:px-4">
                  <Skeleton className="ml-auto h-3.5 w-12 rounded-full sm:ml-0 sm:w-14" />
                </div>
              </div>
            ))}
          </div>
        </LiquidGlassCard>
      </div>
    </div>
  )
}
