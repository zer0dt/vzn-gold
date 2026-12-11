import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Skeleton } from '@/app/components/ui/skeleton'

const SKELETON_ROWS: Array<{
  id: string
  authorWidth: string
  summaryWidth: string
  hasSats: boolean
}> = [
  { id: 'r1', authorWidth: 'w-14 sm:w-20', summaryWidth: 'w-4/5', hasSats: true },
  { id: 'r2', authorWidth: 'w-16 sm:w-24', summaryWidth: 'w-3/5', hasSats: false },
  { id: 'r3', authorWidth: 'w-12 sm:w-16', summaryWidth: 'w-11/12', hasSats: true },
  { id: 'r4', authorWidth: 'w-20 sm:w-24', summaryWidth: 'w-2/3', hasSats: true },
  { id: 'r5', authorWidth: 'w-14 sm:w-20', summaryWidth: 'w-3/4', hasSats: false },
  { id: 'r6', authorWidth: 'w-16 sm:w-20', summaryWidth: 'w-5/6', hasSats: true },
  { id: 'r7', authorWidth: 'w-12 sm:w-16', summaryWidth: 'w-1/2', hasSats: false },
  { id: 'r8', authorWidth: 'w-20 sm:w-24', summaryWidth: 'w-4/5', hasSats: true },
  { id: 'r9', authorWidth: 'w-14 sm:w-20', summaryWidth: 'w-2/3', hasSats: false },
  { id: 'r10', authorWidth: 'w-16 sm:w-24', summaryWidth: 'w-11/12', hasSats: true },
  { id: 'r11', authorWidth: 'w-12 sm:w-16', summaryWidth: 'w-3/5', hasSats: true },
  { id: 'r12', authorWidth: 'w-16 sm:w-20', summaryWidth: 'w-3/4', hasSats: false },
  { id: 'r13', authorWidth: 'w-20 sm:w-24', summaryWidth: 'w-4/5', hasSats: true },
  { id: 'r14', authorWidth: 'w-14 sm:w-16', summaryWidth: 'w-2/3', hasSats: false },
  { id: 'r15', authorWidth: 'w-16 sm:w-20', summaryWidth: 'w-5/6', hasSats: true },
  { id: 'r16', authorWidth: 'w-12 sm:w-20', summaryWidth: 'w-1/2', hasSats: false },
  { id: 'r17', authorWidth: 'w-16 sm:w-24', summaryWidth: 'w-3/4', hasSats: true },
  { id: 'r18', authorWidth: 'w-14 sm:w-20', summaryWidth: 'w-11/12', hasSats: false },
  { id: 'r19', authorWidth: 'w-20 sm:w-24', summaryWidth: 'w-3/5', hasSats: true },
  { id: 'r20', authorWidth: 'w-14 sm:w-16', summaryWidth: 'w-4/5', hasSats: true },
]

export function VznPulseSkeleton() {
  return (
    <div
      className="space-y-3"
      role="status"
      aria-busy="true"
      aria-label="Loading VZN Pulse"
    >
      <span className="sr-only">Loading VZN Pulse…</span>

      {/* Mobile-only network strip — mirrors MobileNetworkStrip */}
      <div className="xl:hidden">
        <LiquidGlassCard interactive={false} className="rounded-2xl px-3.5 py-2.5">
          <div className="space-y-2">
            <div>
              <div className="flex h-4 items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Skeleton className="h-2.5 w-10 shrink-0 rounded-full" />
                  <Skeleton className="h-3 w-28 rounded-full" />
                </div>
                <Skeleton className="h-2.5 w-20 shrink-0 rounded-full" />
              </div>

              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-foreground/[0.08] dark:bg-white/[0.08]">
                <Skeleton className="h-full w-2/5 rounded-full" />
              </div>
            </div>

            <div className="flex h-4 items-center justify-between gap-2 border-t border-foreground/[0.06] pt-1.5 dark:border-white/[0.06]">
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-2.5 w-8 rounded-full" />
                <Skeleton className="h-3 w-14 rounded-full" />
              </div>
              <div className="flex items-center gap-1.5">
                <Skeleton className="h-2.5 w-12 rounded-full" />
                <Skeleton className="h-3 w-20 rounded-full" />
              </div>
            </div>
          </div>
        </LiquidGlassCard>
      </div>

      {/* Main VZN Pulse Terminal Card — mirrors VznPulseClient */}
      <LiquidGlassCard interactive={false} className="rounded-3xl overflow-hidden">
        {/* Filter bar + /min rate on one single header row */}
        <div className="flex items-center justify-between gap-2 border-b border-foreground/[0.08] dark:border-white/[0.08] px-3.5 py-2">
          <div className="flex items-center gap-1">
            <div className="rounded-md bg-foreground/[0.08] dark:bg-white/[0.1] px-2 py-1">
              <Skeleton className="h-3 w-5 rounded-full" />
            </div>
            <div className="px-2 py-1">
              <Skeleton className="h-3 w-9 rounded-full" />
            </div>
            <div className="px-2 py-1">
              <Skeleton className="h-3 w-9 rounded-full" />
            </div>
            <div className="px-2 py-1">
              <Skeleton className="h-3 w-12 rounded-full" />
            </div>
          </div>

          <Skeleton className="h-3 w-10 shrink-0 rounded-full" />
        </div>

        {/* Tight terminal log lines (20 rows matching VISIBLE_STEP) */}
        <div className="overflow-hidden py-1.5">
          <div>
            {SKELETON_ROWS.map((row) => (
              <div
                key={row.id}
                className="flex items-center gap-2 px-3.5 py-1.5 font-mono text-[11px] sm:text-xs leading-snug"
              >
                {/* Blocks age column */}
                <div className="w-[54px] shrink-0">
                  <Skeleton className="h-3 w-10 rounded-full" />
                </div>

                {/* Type column */}
                <div className="w-[38px] shrink-0">
                  <Skeleton className="h-3 w-8 rounded-full" />
                </div>

                {/* Author -> snippet */}
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <Skeleton className="h-4 w-4 sm:h-[18px] sm:w-[18px] shrink-0 rounded-full" />
                  <Skeleton className={`h-3 shrink-0 rounded-full ${row.authorWidth}`} />
                  <span
                    className="shrink-0 text-muted-foreground/30"
                    aria-hidden="true"
                  >
                    →
                  </span>
                  <div className="min-w-0 flex-1">
                    <Skeleton className={`h-3 rounded-full ${row.summaryWidth}`} />
                  </div>
                </div>

                {/* Right sats column on mint rows */}
                {row.hasSats ? (
                  <Skeleton className="h-3 w-16 sm:w-20 shrink-0 rounded-full" />
                ) : null}
              </div>
            ))}
          </div>

          {/* Show more footer row */}
          <div className="border-t border-foreground/[0.06] dark:border-white/[0.06] px-3.5 pt-2 pb-1 text-center">
            <div className="inline-flex items-center justify-center px-3 py-1.5">
              <Skeleton className="h-3 w-24 rounded-full" />
            </div>
          </div>
        </div>
      </LiquidGlassCard>
    </div>
  )
}
