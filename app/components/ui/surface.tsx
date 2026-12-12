import * as React from 'react'
import { cn } from '@/app/lib/utils'

export const Surface = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div ref={ref} className={cn('vzn-surface', className)} {...props}>
      <div className="relative z-10">{children}</div>
    </div>
  ),
)

Surface.displayName = 'Surface'
