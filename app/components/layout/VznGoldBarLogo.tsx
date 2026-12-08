'use client'

import Image from 'next/image'
import { cn } from '@/app/lib/utils'

interface VznGoldBarLogoProps {
  className?: string
}

/**
 * Standalone 3D metallic gold VZN wordmark with transparent background.
 */
export function VznGoldBarLogo({ className }: VznGoldBarLogoProps) {
  return (
    <span className="relative inline-flex items-center justify-center">
      {/* Soft warm gold ambient halo on light mode */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-4 -inset-y-2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(251,191,36,0.42)_0%,rgba(245,158,11,0.16)_48%,transparent_74%)] blur-md dark:opacity-0"
      />
      <Image
        src="/icons/vzn.png"
        alt="VZN.gold"
        width={2172}
        height={724}
        priority
        className={cn(
          'relative h-11 w-auto -translate-x-[2.5%] select-none object-contain [filter:drop-shadow(0_2px_4px_rgba(120,53,15,0.22))_drop-shadow(0_0_14px_rgba(245,158,11,0.42))] dark:[filter:drop-shadow(0_0_16px_rgba(245,158,11,0.34))]',
          className,
        )}
      />
    </span>
  )
}
