import { ArrowLeft } from 'lucide-react'

import BackButton from '@/app/components/BackButton'
import { ProfileSkeleton } from '@/app/components/ProfileSkeleton'

export default function BapProfileLoading() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      {/* Header with Back Button (desktop only; mobile uses app bar) */}
      <div className="hidden lg:flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
      </div>

      <ProfileSkeleton />
    </div>
  )
}
