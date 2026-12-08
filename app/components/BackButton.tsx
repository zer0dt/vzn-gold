'use client'

import { useRouter } from 'next/navigation'
import type { ReactNode } from 'react'
import { markFeedRestorePending } from '@/app/lib/feed-scroll'

interface BackButtonProps {
  children?: ReactNode
}

export default function BackButton({ children }: BackButtonProps) {
  const router = useRouter()
  
  const handleBack = () => {
    markFeedRestorePending()
    router.back()
  }
  
  return (
    <button
      type="button"
      onClick={handleBack}
      className="vzn-liquid-glass-btn inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
      aria-label="Go back"
    >
      {children}
    </button>
  )
} 