'use client'

import { Loader2 } from 'lucide-react'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'

export default function VaultLoadingState({
  message = 'Loading your vault...',
}: {
  message?: string
}) {
  return (
    <LiquidGlassCard interactive={false} className="rounded-3xl p-12">
      <div className="flex flex-col items-center justify-center min-h-[220px] space-y-3">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400" />
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          {message}
        </p>
      </div>
    </LiquidGlassCard>
  )
}
