import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import { MobilePageLogo } from '@/app/components/layout/VznGoldBarLogo'
import { VznPulseSkeleton } from './VznPulseSkeleton'

export default function VznPulseLoading() {
  return (
    <div className="w-full max-w-2xl mx-auto lg:mt-8 px-4 pb-8">
      <div className="hidden lg:flex mb-6 items-center gap-3">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <span className="sr-only">VZN Pulse</span>
      </div>

      <Link
        href="/"
        aria-label="VZN.gold Home"
        className="mx-auto block w-fit max-w-full rounded-lg transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-amber-400/50 lg:hidden"
      >
        <MobilePageLogo />
      </Link>

      <VznPulseSkeleton />
    </div>
  )
}
