'use client'

import {
  useCallback,
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import { markFabDragActive } from '@/app/components/layout/fab-drag-gate'

const STORAGE_KEY = 'vzn-fab-offset'
/** Max distance (px) from the default FAB anchor. */
const DRAG_RADIUS_PX = 120
/** Movement before a press counts as a drag (keeps taps working). */
const DRAG_THRESHOLD_PX = 8
/** Keep a little air from the screen edges. */
const VIEW_MARGIN_PX = 8

type Offset = { x: number; y: number }

function clampToRadius(x: number, y: number, radius: number): Offset {
  const distance = Math.hypot(x, y)
  if (distance <= radius || distance === 0) return { x, y }
  const scale = radius / distance
  return { x: x * scale, y: y * scale }
}

function getViewportBounds() {
  const vv = window.visualViewport
  const left = (vv?.offsetLeft ?? 0) + VIEW_MARGIN_PX
  const top = (vv?.offsetTop ?? 0) + VIEW_MARGIN_PX
  const width = vv?.width ?? window.innerWidth
  const height = vv?.height ?? window.innerHeight
  return {
    left,
    top,
    right: left + width - VIEW_MARGIN_PX * 2,
    bottom: top + height - VIEW_MARGIN_PX * 2,
  }
}

/**
 * Clamp to drag radius, then keep the FAB's box fully inside the visual viewport.
 * `restLeft/restTop` are the element's top-left when offset is (0,0).
 */
function clampOffset(
  x: number,
  y: number,
  size: { width: number; height: number },
  rest: { left: number; top: number },
  radius: number
): Offset {
  // Prefer the drag radius, then hard-clamp to the visible viewport so the
  // FAB can never sit off-screen (viewport wins near the edges).
  let next = clampToRadius(x, y, radius)
  const view = getViewportBounds()

  // Not laid out yet (or display:none) — keep radius clamp only.
  if (size.width < 1 || size.height < 1) {
    return next
  }

  const minX = view.left - rest.left
  const maxX = view.right - (rest.left + size.width)
  const minY = view.top - rest.top
  const maxY = view.bottom - (rest.top + size.height)

  // Degenerate bounds (max < min) — don't invent a zeroed position.
  if (maxX < minX || maxY < minY) {
    return next
  }

  return {
    x: Math.min(maxX, Math.max(minX, next.x)),
    y: Math.min(maxY, Math.max(minY, next.y)),
  }
}

function readStoredOffset(): Offset {
  if (typeof window === 'undefined') return { x: 0, y: 0 }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { x: 0, y: 0 }
    const parsed = JSON.parse(raw) as Partial<Offset>
    if (
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y)
    ) {
      return { x: 0, y: 0 }
    }
    return clampToRadius(parsed.x, parsed.y, DRAG_RADIUS_PX)
  } catch {
    return { x: 0, y: 0 }
  }
}

function writeStoredOffset(offset: Offset) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(offset))
  } catch {
    // ignore quota / private mode
  }
}

/**
 * Fixed mobile FAB anchor with a small draggable radius for thumb placement.
 * Persists offset in localStorage. Taps still open the menu (drag threshold).
 * Offset is always kept on-screen (visual viewport + margin).
 */
export default function MovableFabShell({ children }: { children: ReactNode }) {
  const [offset, setOffset] = useState<Offset>({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const [ready, setReady] = useState(false)

  const shellRef = useRef<HTMLDivElement>(null)
  const offsetRef = useRef<Offset>({ x: 0, y: 0 })
  const originRef = useRef<Offset>({ x: 0, y: 0 })
  const startPointerRef = useRef<{ x: number; y: number } | null>(null)
  const didDragRef = useRef(false)
  const suppressClickRef = useRef(false)
  const hydratedRef = useRef(false)

  const measureAndClamp = useCallback((candidate: Offset): Offset => {
    const el = shellRef.current
    if (!el) return clampToRadius(candidate.x, candidate.y, DRAG_RADIUS_PX)

    const rect = el.getBoundingClientRect()
    const current = offsetRef.current
    const rest = {
      left: rect.left - current.x,
      top: rect.top - current.y,
    }
    return clampOffset(
      candidate.x,
      candidate.y,
      { width: rect.width, height: rect.height },
      rest,
      DRAG_RADIUS_PX
    )
  }, [])

  const applyOffset = useCallback(
    (candidate: Offset, persist: boolean) => {
      const next = measureAndClamp(candidate)
      offsetRef.current = next
      setOffset(next)
      if (persist) {
        writeStoredOffset(next)
      }
      return next
    },
    [measureAndClamp]
  )

  // Restore + clamp before paint so a refresh keeps the dragged spot.
  useLayoutEffect(() => {
    const stored = readStoredOffset()
    offsetRef.current = stored
    setOffset(stored)
    // Second pass after layout so viewport clamp uses real box metrics.
    const next = measureAndClamp(stored)
    offsetRef.current = next
    setOffset(next)
    hydratedRef.current = true
    setReady(true)
  }, [measureAndClamp])

  // Re-clamp after rotate / browser chrome show-hide / resize.
  useEffect(() => {
    const reclamp = () => {
      if (!hydratedRef.current) return
      applyOffset(offsetRef.current, true)
    }
    window.addEventListener('resize', reclamp)
    window.visualViewport?.addEventListener('resize', reclamp)
    window.visualViewport?.addEventListener('scroll', reclamp)
    return () => {
      window.removeEventListener('resize', reclamp)
      window.visualViewport?.removeEventListener('resize', reclamp)
      window.visualViewport?.removeEventListener('scroll', reclamp)
    }
  }, [applyOffset])

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    startPointerRef.current = { x: event.clientX, y: event.clientY }
    originRef.current = offsetRef.current
    didDragRef.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!startPointerRef.current) return

    const dx = event.clientX - startPointerRef.current.x
    const dy = event.clientY - startPointerRef.current.y

    if (!didDragRef.current) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
      didDragRef.current = true
      setDragging(true)
      // Arm suppress as soon as movement counts as a drag.
      markFabDragActive()
    }

    applyOffset(
      {
        x: originRef.current.x + dx,
        y: originRef.current.y + dy,
      },
      false
    )
  }

  const endPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!startPointerRef.current) return

    const dragged = didDragRef.current
    startPointerRef.current = null
    didDragRef.current = false
    setDragging(false)

    if (dragged) {
      suppressClickRef.current = true
      markFabDragActive()
      applyOffset(offsetRef.current, true)
      // Block trigger activate / synthetic click after a drag.
      event.preventDefault()
      event.stopPropagation()
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      ref={shellRef}
      className="fixed right-6 z-[100] lg:hidden bottom-[calc(1.5rem+env(safe-area-inset-bottom,0px)+3.5rem)] touch-none select-none"
      style={{
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
        cursor: dragging ? 'grabbing' : 'grab',
        // No transition until hydrated — avoids animating from 0 → saved offset.
        transition:
          !ready || dragging ? 'none' : 'transform 120ms ease-out',
        // Avoid a one-frame flash at the default anchor before restore.
        visibility: ready ? 'visible' : 'hidden',
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUpCapture={endPointer}
      onPointerCancel={endPointer}
      onClickCapture={(event) => {
        if (!suppressClickRef.current) return
        event.preventDefault()
        event.stopPropagation()
        suppressClickRef.current = false
      }}
    >
      {children}
    </div>
  )
}
