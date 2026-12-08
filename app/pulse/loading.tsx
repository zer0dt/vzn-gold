import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import { VznGoldBarLogo } from '@/app/components/layout/VznGoldBarLogo'
import { VznPulseSkeleton } from './VznPulseSkeleton'

export default function VznPulseLoading() {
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

      <VznPulseSkeleton />
    </div>
  )
}
