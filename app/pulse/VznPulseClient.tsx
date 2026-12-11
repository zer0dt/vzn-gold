'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Avatar, AvatarFallback, AvatarImage } from '@/app/components/ui/avatar'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { useBSVPrice } from '@/app/hooks/use-bsv-price'
import { formatProfileDisplayName } from '@/app/lib/display-username'
import { bananaBlocksTxUrl } from '@/app/lib/explorer'
import { profilePath } from '@/app/lib/profile-path'
import { formatSatsAbbreviated, formatUSD } from '@/app/lib/utils'
import { MobileNetworkStrip } from './MobileNetworkStrip'
import {
  isOverlayStreamConnected,
  OVERLAY_POSTS_TOPIC,
  OVERLAY_TOKEN_TOPIC,
  subscribeOverlayStream,
} from '@/app/lib/overlay/browser-sse'
import type { PulseEvent, PulseEventType, PulseSnapshot } from '@/app/lib/overlay/pulse'

type PulseFilter = 'all' | PulseEventType

const MAX_EVENTS = 150
const VISIBLE_STEP = 20
const SSE_DEBOUNCE_MS = 450
const FALLBACK_POLL_MS = 30_000

function formatBlocksAge(
  itemBlockHeight: number,
  currentBlockHeight: number,
  type: PulseEventType
): string {
  if (itemBlockHeight <= 0) {
    return '0 blk'
  }
  if (currentBlockHeight > 0) {
    // Mints record the tip height at creation (before being mined into tip + 1),
    // whereas posts record 0 in mempool and the mined block height once confirmed.
    const blocks =
      type === 'mint'
        ? Math.max(0, currentBlockHeight - itemBlockHeight)
        : Math.max(1, currentBlockHeight - itemBlockHeight + 1)
    return `${blocks.toLocaleString()} blk`
  }
  return `#${itemBlockHeight}`
}

function mergePulseEvents(
  existing: PulseEvent[],
  incoming: PulseEvent[],
  currentTip: number
): {
  merged: PulseEvent[]
  newIds: Set<string>
} {
  const existingIds = new Set(existing.map((e) => e.id))
  const byId = new Map<string, PulseEvent>()
  const newIds = new Set<string>()

  for (const item of existing) {
    byId.set(item.id, item)
  }
  for (const item of incoming) {
    if (!existingIds.has(item.id)) {
      newIds.add(item.id)
    }
    byId.set(item.id, item)
  }

  const allItems = Array.from(byId.values())
  const maxSeenHeight = Math.max(currentTip, ...allItems.map((e) => e.blockHeight))
  const mempoolSortHeight = maxSeenHeight + 1
  const normalizedSortHeight = (e: PulseEvent): number => {
    if (e.blockHeight <= 0) return mempoolSortHeight
    return e.type === 'mint' ? e.blockHeight + 1 : e.blockHeight
  }

  const TYPE_RECENCY_RANK: Record<PulseEventType, number> = {
    mint: 2,
    reply: 1,
    post: 0,
  }

  const merged = allItems
    .sort((a, b) => {
      const heightDiff = normalizedSortHeight(b) - normalizedSortHeight(a)
      if (heightDiff !== 0) return heightDiff
      if (a.targetTxid && a.targetTxid.toLowerCase() === b.txid.toLowerCase()) return -1
      if (b.targetTxid && b.targetTxid.toLowerCase() === a.txid.toLowerCase()) return 1
      const timeDiff = Date.parse(b.timestamp) - Date.parse(a.timestamp)
      if (Math.abs(timeDiff) > 1000) return timeDiff
      return TYPE_RECENCY_RANK[b.type] - TYPE_RECENCY_RANK[a.type]
    })
    .slice(0, MAX_EVENTS)

  return { merged, newIds }
}

const TYPE_STYLES: Record<PulseEventType, { label: string; className: string }> = {
  post: {
    label: 'post',
    className: 'text-emerald-600 dark:text-emerald-400',
  },
  reply: {
    label: 'reply',
    className: 'text-sky-600 dark:text-sky-400',
  },
  mint: {
    label: 'mint',
    className: 'text-amber-600 dark:text-amber-400',
  },
}

const FILTERS: Array<{ id: PulseFilter; label: string }> = [
  { id: 'all', label: 'all' },
  { id: 'mint', label: 'mints' },
  { id: 'post', label: 'posts' },
  { id: 'reply', label: 'replies' },
]

export function VznPulseClient({
  initialSnapshot,
  initialBlockHeight = 0,
}: {
  initialSnapshot: PulseSnapshot
  initialBlockHeight?: number
}) {
  const router = useRouter()
  const reduceMotion = useReducedMotion()
  const { blockHeight: contextBlockHeight } = useBlockHeightContext()
  const blockHeight = contextBlockHeight || initialBlockHeight
  const { bsvPrice } = useBSVPrice()

  const [events, setEvents] = useState<PulseEvent[]>(initialSnapshot.events)
  const [filter, setFilter] = useState<PulseFilter>('all')
  const [tabDirection, setTabDirection] = useState<1 | -1>(1)
  const [visibleCount, setVisibleCount] = useState(VISIBLE_STEP)
  const [flashIds, setFlashIds] = useState<Set<string>>(() => new Set())
  const [nowMs, setNowMs] = useState(() => Date.now())

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const inFlightRef = useRef(false)

  const fetchLatest = useCallback(async (refresh = true) => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try {
      const url = refresh
        ? '/api/overlay/pulse?limit=40&refresh=1'
        : '/api/overlay/pulse?limit=40'
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) return
      const snapshot = (await res.json()) as PulseSnapshot
      if (!Array.isArray(snapshot.events)) return

      setEvents((prev) => {
        const { merged, newIds } = mergePulseEvents(prev, snapshot.events, blockHeight)
        if (newIds.size > 0) {
          setFlashIds(newIds)
          if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
          flashTimerRef.current = setTimeout(() => {
            setFlashIds(new Set())
          }, 1600)
        }
        return merged
      })
      setNowMs(Date.now())
    } catch {
      // Keep existing events visible on transient network error
    } finally {
      inFlightRef.current = false
    }
  }, [blockHeight])

  const scheduleRefresh = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null
      void fetchLatest(true)
    }, SSE_DEBOUNCE_MS)
  }, [fetchLatest])

  // Subscribe to shared SSE hub for real-time BSocial posts/replies + VZN lock-like mints
  useEffect(() => {
    const unsubPosts = subscribeOverlayStream(OVERLAY_POSTS_TOPIC, () => {
      scheduleRefresh()
    })
    const unsubMints = OVERLAY_TOKEN_TOPIC
      ? subscribeOverlayStream(OVERLAY_TOKEN_TOPIC, () => {
          scheduleRefresh()
        })
      : () => {}

    // Gentle fallback poll only when tab is visible and SSE isn't connected
    const pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      setNowMs(Date.now())
      if (!isOverlayStreamConnected()) {
        void fetchLatest(false)
      }
    }, FALLBACK_POLL_MS)

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now())
        void fetchLatest(false)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      unsubPosts()
      unsubMints()
      clearInterval(pollTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current)
    }
  }, [fetchLatest, scheduleRefresh])

  // Rolling rate over the last 10 minutes (events / min)
  const eventsPerMin = useMemo(() => {
    const windowMs = 10 * 60 * 1000
    const recentCount = events.filter((e) => {
      const ts = Date.parse(e.timestamp)
      return Number.isFinite(ts) && nowMs - ts <= windowMs && nowMs - ts >= -60_000
    }).length
    const rate = recentCount / 10
    if (rate === 0) return '0/min'
    if (rate < 1) return `${rate.toFixed(1)}/min`
    return `${Math.round(rate)}/min`
  }, [events, nowMs])

  const filteredEvents = useMemo(() => {
    if (filter === 'all') return events
    return events.filter((e) => e.type === filter)
  }, [events, filter])

  const visibleEvents = useMemo(
    () => filteredEvents.slice(0, visibleCount),
    [filteredEvents, visibleCount]
  )
  const visibleBatches = useMemo(() => {
    const batches: Array<{ id: string; isInitial: boolean; items: PulseEvent[] }> = []
    for (let i = 0; i < visibleEvents.length; i += VISIBLE_STEP) {
      batches.push({
        id: `${filter}-offset-${i}`,
        isInitial: i === 0,
        items: visibleEvents.slice(i, i + VISIBLE_STEP),
      })
    }
    return batches
  }, [filter, visibleEvents])
  const remainingCount = Math.max(0, filteredEvents.length - visibleEvents.length)

  const renderEventRow = (
    event: PulseEvent,
    rowIdx: number,
    animateEntrance: boolean
  ) => {
    const typeStyle = TYPE_STYLES[event.type]
    const fallbackAuthor =
      event.authorBapId ||
      (event.authorAddress ? `..${event.authorAddress.slice(-6)}` : 'anon')
    const authorLabel = formatProfileDisplayName(event.authorName, {
      bapId: event.authorBapId,
      fallback: fallbackAuthor,
    })
    const authorHref = profilePath({ bap_id: event.authorBapId })
    const rowTargetTxid = event.targetTxid || event.txid
    const isFlashing = flashIds.has(event.id)

    const rowClassName = `flex cursor-pointer items-center gap-2 px-3.5 py-1.5 font-mono text-[11px] sm:text-xs leading-snug transition-colors hover:bg-foreground/[0.04] dark:hover:bg-white/[0.05] focus-visible:outline-none focus-visible:bg-foreground/[0.05] ${
      isFlashing ? 'bg-amber-400/15 dark:bg-amber-400/10' : ''
    }`

    const rowChildren = (
      <>
        {/* Blocks since latest — links to tx on BananaBlocks */}
        <a
          href={bananaBlocksTxUrl(event.txid)}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="w-[54px] shrink-0 tabular-nums text-muted-foreground/75 whitespace-nowrap transition-colors hover:text-amber-700 hover:underline underline-offset-2 dark:hover:text-amber-300"
          title={
            event.blockHeight > 0
              ? `Block #${event.blockHeight.toLocaleString()} · View ${event.txid} on BananaBlocks`
              : `0 blocks (mempool) · View ${event.txid} on BananaBlocks`
          }
        >
          {formatBlocksAge(event.blockHeight, blockHeight, event.type)}
        </a>

        {/* Type */}
        <span className={`w-[38px] shrink-0 font-semibold ${typeStyle.className}`}>
          {typeStyle.label}
        </span>

        {/* Author -> snippet */}
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {authorHref ? (
            <Link
              href={authorHref}
              onClick={(e) => e.stopPropagation()}
              className="group/author inline-flex max-w-[114px] sm:max-w-[144px] shrink-0 items-center gap-1.5 font-semibold text-foreground hover:text-amber-700 dark:hover:text-amber-300"
              title={event.authorName || event.authorBapId || authorLabel}
            >
              <Avatar className="h-4 w-4 sm:h-[18px] sm:w-[18px] shrink-0 ring-1 ring-foreground/10 dark:ring-white/15 group-hover/author:ring-amber-400/60 transition-all">
                <AvatarImage
                  src={event.authorAvatarUrl || '/default-avy.png'}
                  alt=""
                />
                <AvatarFallback className="text-[9px]">
                  {authorLabel.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="truncate group-hover/author:underline underline-offset-2">
                {authorLabel}
              </span>
            </Link>
          ) : (
            <span
              className="inline-flex max-w-[114px] sm:max-w-[144px] shrink-0 items-center gap-1.5 font-semibold text-foreground"
              title={authorLabel}
            >
              <Avatar className="h-4 w-4 sm:h-[18px] sm:w-[18px] shrink-0 ring-1 ring-foreground/10 dark:ring-white/15">
                <AvatarImage
                  src={event.authorAvatarUrl || '/default-avy.png'}
                  alt=""
                />
                <AvatarFallback className="text-[9px]">
                  {authorLabel.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <span className="truncate">{authorLabel}</span>
            </span>
          )}

          <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">
            →
          </span>

          <span className="min-w-0 flex-1 truncate text-foreground/75 dark:text-foreground/70">
            {event.summary || `#${rowTargetTxid.slice(0, 8)}…`}
          </span>
        </div>

        {/* Right value column (sats for mints) */}
        {event.type === 'mint' && typeof event.satsAmount === 'number' ? (
          <span
            className="shrink-0 tabular-nums font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap"
            title={
              bsvPrice
                ? `${event.satsAmount.toLocaleString()} sats (${formatUSD(event.satsAmount, bsvPrice)})`
                : `${event.satsAmount.toLocaleString()} sats`
            }
          >
            🔒 {formatSatsAbbreviated(event.satsAmount)} sats
          </span>
        ) : null}
      </>
    )

    const handleActivate = () => router.push(`/tx/${rowTargetTxid}`)
    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        handleActivate()
      }
    }

    if (!animateEntrance || reduceMotion) {
      return (
        <div
          key={event.id}
          role="link"
          tabIndex={0}
          onClick={handleActivate}
          onKeyDown={handleKeyDown}
          className={rowClassName}
        >
          {rowChildren}
        </div>
      )
    }

    return (
      <motion.div
        key={event.id}
        role="link"
        tabIndex={0}
        onClick={handleActivate}
        onKeyDown={handleKeyDown}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: 0.24,
          delay: Math.min(rowIdx, 14) * 0.015,
          ease: [0.22, 1, 0.36, 1],
        }}
        className={rowClassName}
      >
        {rowChildren}
      </motion.div>
    )
  }

  return (
    <div className="space-y-3">
      {/* Ultra-compact mobile-only network strip */}
      <MobileNetworkStrip blockHeight={blockHeight} />

      {/* Minimal VZN Pulse Terminal Card */}
      <LiquidGlassCard className="rounded-3xl overflow-hidden">
        {/* Filter bar + /min rate on one single header row */}
        <div className="flex items-center justify-between gap-2 border-b border-foreground/[0.08] dark:border-white/[0.08] px-3.5 py-2 font-mono text-[11px]">
          <div
            role="tablist"
            aria-label="Filter pulse events"
            className="flex items-center gap-1"
          >
            {FILTERS.map((item, idx) => {
              const active = filter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    if (item.id === filter) return
                    const prevIdx = FILTERS.findIndex((f) => f.id === filter)
                    setTabDirection(idx >= prevIdx ? 1 : -1)
                    setFilter(item.id)
                    setVisibleCount(VISIBLE_STEP)
                  }}
                  className={`relative shrink-0 rounded-md px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${
                    active
                      ? 'font-semibold text-foreground'
                      : 'text-muted-foreground/80 hover:text-foreground'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="pulse-filter-pill"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 460, damping: 34 }
                      }
                      className="absolute inset-0 rounded-md bg-foreground/[0.08] dark:bg-white/[0.1]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              )
            })}
          </div>

          <span className="shrink-0 tabular-nums text-muted-foreground">
            {eventsPerMin}
          </span>
        </div>

        {/* Tight terminal log lines */}
        <div className="overflow-hidden py-1.5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={filter}
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, x: tabDirection * 12 }
              }
              animate={{ opacity: 1, x: 0 }}
              exit={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, x: tabDirection * -10 }
              }
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              {filteredEvents.length === 0 ? (
                <div className="py-10 text-center font-mono text-xs text-muted-foreground">
                  no recent activity
                </div>
              ) : (
                <div>
                  {visibleBatches.map((batch) =>
                    batch.isInitial ? (
                      <div key={batch.id}>
                        {batch.items.map((event, rowIdx) =>
                          renderEventRow(event, rowIdx, false)
                        )}
                      </div>
                    ) : (
                      <motion.div
                        key={batch.id}
                        initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        transition={
                          reduceMotion
                            ? { duration: 0.12 }
                            : {
                                height: { duration: 0.36, ease: [0.22, 1, 0.36, 1] },
                                opacity: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
                              }
                        }
                        className="overflow-hidden"
                      >
                        {batch.items.map((event, rowIdx) =>
                          renderEventRow(event, rowIdx, true)
                        )}
                      </motion.div>
                    )
                  )}

                  <AnimatePresence initial={false}>
                    {remainingCount > 0 && (
                      <motion.div
                        key="pulse-show-more"
                        initial={false}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={
                          reduceMotion
                            ? { opacity: 0 }
                            : { height: 0, opacity: 0 }
                        }
                        transition={
                          reduceMotion
                            ? { duration: 0.12 }
                            : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
                        }
                        className="overflow-hidden"
                      >
                        <div className="border-t border-foreground/[0.06] dark:border-white/[0.06] px-3.5 pt-2 pb-1 text-center">
                          <motion.button
                            type="button"
                            whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                            transition={{ duration: 0.1 }}
                            onClick={() => setVisibleCount((prev) => prev + VISIBLE_STEP)}
                            className="inline-flex items-center rounded-md px-3 py-1 font-mono text-[11px] text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-white/[0.06] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
                          >
                            show more ({remainingCount})
                          </motion.button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </LiquidGlassCard>
    </div>
  )
}
