import { ArrowLeft } from 'lucide-react'
import BackButton from '@/app/components/BackButton'
import Brc100Client from '@/app/brc100/Brc100Client'

export default function Brc100Page() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <div className="flex-1 flex justify-between items-center">
          <h1 className="font-vzn-headings text-2xl font-normal tracking-tight">
            BRC-100
          </h1>
        </div>
      </div>

      <Brc100Client />
    </div>
  )
}
