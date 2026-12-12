import { PostSkeleton } from "./PostSkeleton"
import { Surface } from "./ui/surface"

function FeedTabsSkeleton() {
  return (
    <>
      <div className="fixed inset-x-0 top-2 z-40 flex justify-center py-0.5 lg:hidden">
        <Surface className="rounded-full p-1">
          <div role="tablist" aria-hidden className="flex gap-1">
            <span className="vzn-selected rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.12em]">
              New
            </span>
            <span className="rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
              Top
            </span>
          </div>
        </Surface>
      </div>

      {/* Desktop floating tabs — mirrors Feed.tsx desktop header */}
      <div className="hidden shrink-0 lg:block">
        <div className="flex flex-col px-3 pt-4 pb-3 sm:px-4 space-y-1.5 max-w-4xl mx-auto">
          <Surface className="mx-auto w-full max-w-[420px] rounded-full p-1">
            <div role="tablist" aria-hidden className="grid w-full grid-cols-2">
              <span className="vzn-selected inline-flex items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] select-none">
                New
              </span>
              <span className="inline-flex items-center justify-center rounded-full py-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground select-none">
                Top
              </span>
            </div>
          </Surface>
        </div>
      </div>
    </>
  )
}

export default function FeedSkeleton() {
  return (
    <div className="relative h-dvh overflow-hidden bg-transparent lg:flex lg:h-screen lg:flex-col lg:pt-0">
      <FeedTabsSkeleton />

      <div className="relative z-30 h-dvh overflow-hidden pt-14 pb-16 lg:pt-0 lg:h-auto lg:min-h-0 lg:flex-1 lg:pb-8 mb-0 scrollbar-hide">
        <Surface className="rounded-none lg:rounded-3xl">
          <div className="divide-y divide-foreground/10 dark:divide-white/10">
            {Array.from({ length: 9 }).map((_, i) => (
              <PostSkeleton key={i} delayMs={i * 100} />
            ))}
          </div>
        </Surface>
      </div>
    </div>
  )
}
