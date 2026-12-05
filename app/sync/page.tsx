import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import SyncClient from '@/app/sync/SyncClient'

export default function SyncPage() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <div className="flex-1 flex justify-between items-center">
          <h1 className="font-nordwand text-2xl font-bold tracking-tight">
            Overlay Sync
          </h1>
        </div>
      </div>

      <SyncClient />
    </div>
  )
}
