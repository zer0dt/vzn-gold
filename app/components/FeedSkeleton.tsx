import { PostSkeleton } from "./PostSkeleton"
import { LiquidGlassCard } from "./ui/liquid-glass-card"

function FeedTabsSkeleton() {
  return (
    <>
      {/* Mobile floating tabs — mirrors Feed.tsx mobile header */}
      <div className="fixed top-2 left-1/2 transform -translate-x-1/2 z-40 block lg:hidden w-full px-3 pointer-events-none">
        <div className="w-full">
          <div className="w-fit max-w-[calc(100vw-2rem)] mx-auto px-4 py-0.5 bg-transparent border-0 rounded-none shadow-none pointer-events-auto">
            <div className="flex flex-col items-center space-y-1">
              <LiquidGlassCard interactive={false} className="rounded-full p-1">
                <div role="tablist" aria-hidden className="flex gap-1">
                  <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active relative rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800 dark:text-amber-200 select-none">
                    New
                  </span>
                  <span className="rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground select-none">
                    Top
                  </span>
                </div>
              </LiquidGlassCard>
            </div>
          </div>
        </div>
      </div>

      {/* Desktop floating tabs — mirrors Feed.tsx desktop header */}
      <div className="hidden shrink-0 lg:block">
        <div className="flex flex-col px-3 pt-4 pb-3 sm:px-4 space-y-1.5 max-w-4xl mx-auto">
          <LiquidGlassCard interactive={false} className="mx-auto w-full max-w-[420px] rounded-full p-1">
            <div role="tablist" aria-hidden className="grid w-full grid-cols-2">
              <span className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active inline-flex items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800 dark:text-amber-200 select-none">
                New
              </span>
              <span className="inline-flex items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground select-none">
                Top
              </span>
            </div>
          </LiquidGlassCard>
        </div>
      </div>
    </>
  )
}

export default function FeedSkeleton() {
  return (
    <div className="relative bg-transparent lg:flex lg:h-screen lg:flex-col lg:pt-0">
      <FeedTabsSkeleton />

      <div className="relative z-30 h-dvh overflow-hidden pb-16 lg:h-auto lg:min-h-0 lg:flex-1 lg:pb-8 pt-14 lg:pt-0 mb-0 scrollbar-hide">
        <LiquidGlassCard interactive={false} className="rounded-none lg:rounded-3xl">
          <div className="divide-y divide-foreground/10 dark:divide-white/10">
            {Array.from({ length: 9 }).map((_, i) => (
              <PostSkeleton key={i} delayMs={i * 100} />
            ))}
          </div>
        </LiquidGlassCard>
      </div>
    </div>
  )
}
