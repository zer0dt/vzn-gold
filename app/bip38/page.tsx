import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import Bip38Client from '@/app/bip38/Bip38Client'

export default function Bip38Page() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <div className="flex-1 flex justify-between items-center">
          <h1 className="font-nordwand text-2xl font-bold tracking-tight">
            BIP38 Recovery
          </h1>
        </div>
      </div>

      <Bip38Client />
    </div>
  )
}
