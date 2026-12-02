import { ArrowLeft, Loader2 } from 'lucide-react'

import BackButton from '@/app/components/BackButton'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'

export default function BapProfileLoading() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      {/* Header with Back Button */}
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
      </div>

      <LiquidGlassCard interactive={false} className="rounded-3xl p-12">
        <div className="flex flex-col items-center justify-center min-h-[220px] gap-3">
          <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400" />
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            Loading profile…
          </p>
        </div>
      </LiquidGlassCard>
    </div>
  )
}
