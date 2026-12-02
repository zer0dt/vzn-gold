'use client'

import * as React from 'react'
import { cn } from '@/app/lib/utils'

interface LiquidGlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Enable subtle pointer-tracking specular sheen across the glass surface. */
  interactive?: boolean
}

/**
 * Tactile Liquid Glass container tuned for VZN.gold's light & dark textured backgrounds.
 * Uses CSS custom properties (`--glass-x`, `--glass-y`) updated directly on the DOM node
 * so pointer-reactive optical refraction runs without React re-renders.
 */
export const LiquidGlassCard = React.forwardRef<HTMLDivElement, LiquidGlassCardProps>(
  ({ className, children, interactive = true, onPointerMove, onPointerLeave, ...props }, ref) => {
    const innerRef = React.useRef<HTMLDivElement | null>(null)

    const setRefs = React.useCallback(
      (node: HTMLDivElement | null) => {
        innerRef.current = node
        if (typeof ref === 'function') {
          ref(node)
        } else if (ref) {
          ref.current = node
        }
      },
      [ref],
    )

    const handlePointerMove = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (interactive && event.pointerType === 'mouse' && innerRef.current) {
          const rect = innerRef.current.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            const x = ((event.clientX - rect.left) / rect.width) * 100
            const y = ((event.clientY - rect.top) / rect.height) * 100
            innerRef.current.style.setProperty('--glass-x', `${x.toFixed(1)}%`)
            innerRef.current.style.setProperty('--glass-y', `${y.toFixed(1)}%`)
            innerRef.current.setAttribute('data-glass-hover', 'true')
          }
        }
        onPointerMove?.(event)
      },
      [interactive, onPointerMove],
    )

    const handlePointerLeave = React.useCallback(
      (event: React.PointerEvent<HTMLDivElement>) => {
        if (interactive && innerRef.current) {
          innerRef.current.removeAttribute('data-glass-hover')
        }
        onPointerLeave?.(event)
      },
      [interactive, onPointerLeave],
    )

    return (
      <div
        ref={setRefs}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        className={cn('vzn-liquid-glass', className)}
        {...props}
      >
        <div className="relative z-10">{children}</div>
      </div>
    )
  },
)

LiquidGlassCard.displayName = 'LiquidGlassCard'
