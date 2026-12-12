'use client'

import { useTheme } from 'next-themes'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/app/lib/utils'
import { sketchStrokes } from './vznSketchStrokes'
import styles from './VznGoldBarLogo.module.css'

interface VznGoldBarLogoProps {
  className?: string
  replay?: number
}

// The sidebar swaps a button for a link on navigation. Don't replay on remount.
let revealed = false

export function HomeLogoButton() {
  const [replay, setReplay] = useState(0)

  return (
    <button
      type="button"
      onClick={() => setReplay(count => count + 1)}
      className="inline-block shrink-0 cursor-pointer hover:opacity-90 hover:scale-[1.02] active:scale-[0.99] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-lg"
      aria-label="Replay VZN.gold logo sketch"
    >
      <VznGoldBarLogo replay={replay} />
    </button>
  )
}

export function VznGoldBarLogo({ className, replay = 0 }: VznGoldBarLogoProps) {
  const { resolvedTheme } = useTheme()
  const replayKey = `${resolvedTheme}:${replay}`
  const hasShown = useRef(false)
  const logo = useRef<HTMLSpanElement>(null)
  const [intro, setIntro] = useState<'waiting' | 'drawing' | 'done'>('waiting')

  useEffect(() => {
    const element = logo.current
    if (!element) return

    // The desktop and mobile logos can both be mounted. Only start the visible one.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || document.hidden) return
      observer.disconnect()
      document.removeEventListener('visibilitychange', observeWhenVisible)
      const skipIntro = !hasShown.current && revealed
      hasShown.current = true
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      setIntro(skipIntro || reducedMotion ? 'done' : 'drawing')
    })
    const observeWhenVisible = () => {
      if (document.hidden) observer.disconnect()
      else observer.observe(element)
    }
    observeWhenVisible()
    document.addEventListener('visibilitychange', observeWhenVisible)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', observeWhenVisible)
    }
  }, [replayKey])

  return (
    <span ref={logo} className="relative inline-flex" data-intro={intro}>
      <svg
        key={replayKey}
        role="img"
        aria-label="VZN.gold"
        className={cn(styles.sketch, 'h-[76px] w-auto aspect-[3/1] -translate-x-[2.5%]', className)}
        viewBox="0 0 750 250"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {sketchStrokes.map(({ d, delay, duration, width, opacity }, index) => (
          <path
            key={index}
            d={d}
            pathLength={1}
            strokeWidth={width}
            strokeOpacity={opacity}
            style={{ animationDelay: `${delay}ms`, animationDuration: `${duration}ms` }}
            onAnimationEnd={index === sketchStrokes.length - 1 ? () => {
              revealed = true
              setIntro('done')
            } : undefined}
          />
        ))}
      </svg>
    </span>
  )
}

export function MobilePageLogo() {
  return (
    <div className="flex justify-center pt-2 pb-1 lg:hidden">
      <VznGoldBarLogo className="h-[clamp(80px,23vw,100px)] translate-x-0" />
    </div>
  )
}
