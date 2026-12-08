import { Suspense } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import { VznGoldBarLogo } from '@/app/components/layout/VznGoldBarLogo'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Skeleton } from '@/app/components/ui/skeleton'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { loadOverlayPulse } from '@/app/lib/overlay/pulse'
import { VznPulseClient } from './VznPulseClient'

export const dynamic = 'force-dynamic'

function VznPulseSkeleton() {
  return (
    <LiquidGlassCard interactive={false} className="rounded-3xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-8 w-8 rounded-xl" />
          <Skeleton className="h-5 w-28 rounded-full" />
        </div>
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <div className="mt-3.5 flex gap-1.5">
        <Skeleton className="h-7 w-12 rounded-full" />
        <Skeleton className="h-7 w-14 rounded-full" />
        <Skeleton className="h-7 w-16 rounded-full" />
        <Skeleton className="h-7 w-14 rounded-full" />
      </div>
      <div className="vzn-liquid-glass-inset mt-3 divide-y divide-foreground/[0.06] rounded-2xl dark:divide-white/[0.06]">
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="flex items-center gap-2 px-3 py-2.5">
            <Skeleton className="h-3 w-9 rounded-full" />
            <Skeleton className="h-3 w-9 rounded-full" />
            <Skeleton className="h-3 w-20 rounded-full" />
            <Skeleton className="h-3 flex-1 rounded-full" />
            <Skeleton className="h-3 w-10 rounded-full" />
          </div>
        ))}
      </div>
    </LiquidGlassCard>
  )
}

async function VznPulseContent() {
  const [initialSnapshot, initialBlockHeight] = await Promise.all([
    loadOverlayPulse({ limit: 40 }),
    getCachedBlockHeight().catch(() => 0),
  ])
  return (
    <VznPulseClient
      initialSnapshot={initialSnapshot}
      initialBlockHeight={initialBlockHeight}
    />
  )
}

export default async function VznPulsePage() {
  return (
    <div className="w-full max-w-2xl mx-auto mt-3 lg:mt-8 px-4 pb-8">
      <div className="hidden lg:flex mb-6 items-center gap-3">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <span className="sr-only">VZN Pulse</span>
      </div>

      <div className="mb-2 flex justify-center lg:hidden">
        <Link
          href="/"
          aria-label="VZN.gold Home"
          className="inline-block transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 rounded-lg"
        >
          <VznGoldBarLogo className="h-[72px] w-auto" />
        </Link>
      </div>

      <Suspense fallback={<VznPulseSkeleton />}>
        <VznPulseContent />
      </Suspense>
    </div>
  )
}
