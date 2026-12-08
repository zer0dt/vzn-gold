import { Suspense } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import { VznGoldBarLogo } from '@/app/components/layout/VznGoldBarLogo'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { loadOverlayPulse } from '@/app/lib/overlay/pulse'
import { VznPulseClient } from './VznPulseClient'
import { VznPulseSkeleton } from './VznPulseSkeleton'

export const dynamic = 'force-dynamic'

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
