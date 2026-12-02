'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, GitFork, Loader2, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/app/components/ui/button'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { ModeToggle } from '@/app/components/ui/mode-toggle'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import FractalTransactionTree from '@/app/tree/FractalTransactionTree'
import type { MintTreeResponse } from './types'

/** Overlay admits a mint's outputs as separate events; wait for the burst before rebuilding. */
const STREAM_REBUILD_DEBOUNCE_MS = 1_500

async function fetchMintTree(): Promise<MintTreeResponse> {
  const response = await fetch('/api/overlay/minters/tree', {
    cache: 'no-store',
  })
  const payload = (await response.json()) as MintTreeResponse & { error?: string }
  if (!response.ok) throw new Error(payload.error || 'Unable to load mint tree')
  return payload
}

function shortOrigin(originId: string): string {
  return originId.length > 24
    ? `${originId.slice(0, 10)}…${originId.slice(-8)}`
    : originId
}

export default function TreePageClient({ originId }: { originId: string }) {
  const queryClient = useQueryClient()
  const [realtimeTxids, setRealtimeTxids] = useState<Set<string>>(() => new Set())
  const [isRefreshing, setIsRefreshing] = useState(false)
  const isRefreshingRef = useRef(false)
  const query = useQuery({
    queryKey: ['mint-fractal-tree', originId],
    queryFn: () => fetchMintTree(),
    enabled: Boolean(originId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  })

  const refreshTree = useCallback(async () => {
    if (isRefreshingRef.current) return
    isRefreshingRef.current = true
    setIsRefreshing(true)
    try {
      // Bypass staleTime so the click always rebuilds from overlay history.
      const tree = await fetchMintTree()
      queryClient.setQueryData(['mint-fractal-tree', originId], tree)
    } finally {
      isRefreshingRef.current = false
      setIsRefreshing(false)
    }
  }, [originId, queryClient])

  const knownOutputIdsRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    knownOutputIdsRef.current = new Set(query.data?.outputs.map((output) => output.id.toLowerCase()))
  }, [query.data])

  const rebuildTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    return () => {
      if (rebuildTimerRef.current) clearTimeout(rebuildTimerRef.current)
    }
  }, [])

  const handleMinterOutpoint = useCallback(
    (rawOutpoint: string) => {
      const [txid, vout] = rawOutpoint.trim().toLowerCase().split(/[._]/)
      if (!txid || !/^[0-9a-f]{64}$/.test(txid) || vout === undefined) return
      if (knownOutputIdsRef.current.has(`${txid}_${vout}`)) return

      setRealtimeTxids((current) => new Set(current).add(txid))
      if (rebuildTimerRef.current) clearTimeout(rebuildTimerRef.current)
      rebuildTimerRef.current = setTimeout(() => void refreshTree(), STREAM_REBUILD_DEBOUNCE_MS)
    },
    [refreshTree]
  )

  useMinterStream({ enabled: Boolean(originId), onMint: handleMinterOutpoint })

  return (
    <div className="min-h-dvh">
      <header className="mx-auto max-w-[1800px] px-3 pt-3 sm:px-6 sm:pt-4">
        <LiquidGlassCard interactive={false} className="rounded-3xl px-3.5 py-2.5 sm:px-5 sm:py-3">
          <div className="flex flex-wrap items-center justify-between gap-y-2.5 sm:flex-nowrap">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
              <Link
                href="/"
                aria-label="Back to VZN.gold"
                className="vzn-liquid-glass-btn inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 sm:h-9 sm:w-9"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <GitFork className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <h1 className="truncate font-nordwand text-base font-bold tracking-tight sm:text-lg">
                    LockLikeMintBRC162Parallel
                  </h1>
                </div>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {originId ? shortOrigin(originId) : 'Origin not configured'} · $VZN
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              {query.data && (
                <div className="vzn-liquid-glass-inset hidden items-center gap-4 rounded-full px-4 py-1.5 text-xs sm:flex">
                  <span>
                    <strong className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                      {query.data.stats.likedBranchCount}
                    </strong>{' '}
                    <span className="text-muted-foreground">likes</span>
                  </span>
                  <span className="h-3 w-px bg-foreground/15 dark:bg-white/15" aria-hidden />
                  <span>
                    <strong className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {query.data.stats.liveOutputCount}
                    </strong>{' '}
                    <span className="text-muted-foreground">live minters</span>
                  </span>
                  <span className="h-3 w-px bg-foreground/15 dark:bg-white/15" aria-hidden />
                  <span>
                    <strong className="font-mono font-semibold tabular-nums">{query.data.stats.maxDepth}</strong>{' '}
                    <span className="text-muted-foreground">generations</span>
                  </span>
                </div>
              )}
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="vzn-liquid-glass-btn h-10 w-10 rounded-full text-foreground/80 hover:text-foreground sm:h-9 sm:w-9"
                onClick={() => void refreshTree()}
                disabled={isRefreshing}
                aria-busy={isRefreshing}
                aria-label="Refresh tree from overlay"
                title="Rebuild tree from overlay"
              >
                <RefreshCw
                  className={`h-4 w-4 transition-colors ${
                    isRefreshing
                      ? 'animate-spin text-amber-600 motion-reduce:animate-none dark:text-amber-400'
                      : ''
                  }`}
                />
              </Button>
              <ModeToggle className="h-10 w-10 rounded-full sm:h-9 sm:w-9" />
            </div>

            {query.data && (
              <div className="vzn-liquid-glass-inset grid w-full grid-cols-3 rounded-2xl px-2 py-2 text-center text-[11px] sm:hidden">
                <span>
                  <strong className="font-mono font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {query.data.stats.likedBranchCount}
                  </strong>{' '}
                  <span className="text-muted-foreground">likes</span>
                </span>
                <span>
                  <strong className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {query.data.stats.liveOutputCount}
                  </strong>{' '}
                  <span className="text-muted-foreground">live</span>
                </span>
                <span>
                  <strong className="font-mono font-semibold tabular-nums">{query.data.stats.maxDepth}</strong>{' '}
                  <span className="text-muted-foreground">gens</span>
                </span>
              </div>
            )}
          </div>
        </LiquidGlassCard>
      </header>

      <main className="mx-auto max-w-[1800px] px-3 py-3 sm:px-6 sm:py-4">
        {!originId ? (
          <LiquidGlassCard interactive={false} className="mx-auto mt-16 max-w-xl rounded-3xl p-6 sm:p-8">
            <h2 className="font-nordwand font-bold text-xl">Origin ID is not configured</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Set NEXT_PUBLIC_LLM21_ORIGIN_ID and restart the application.
            </p>
          </LiquidGlassCard>
        ) : query.isPending ? (
          <div className="flex min-h-[65dvh] items-center justify-center">
            <LiquidGlassCard interactive={false} className="rounded-3xl px-8 py-6">
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-7 w-7 animate-spin text-amber-500 dark:text-amber-400" />
                <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                  Loading $VZN tree…
                </span>
              </div>
            </LiquidGlassCard>
          </div>
        ) : query.isError ? (
          <LiquidGlassCard interactive={false} className="mx-auto mt-16 max-w-xl rounded-3xl p-6 sm:p-8">
            <h2 className="font-nordwand font-bold text-xl">The tree could not be reconstructed</h2>
            <p className="mt-2 text-sm text-muted-foreground">{query.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active mt-5 rounded-full px-5 font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
              onClick={() => void refreshTree()}
            >
              <RefreshCw className="mr-2 h-3.5 w-3.5" />
              Try again
            </Button>
          </LiquidGlassCard>
        ) : query.data ? (
          <FractalTransactionTree tree={query.data} realtimeTxids={realtimeTxids} />
        ) : null}
      </main>
    </div>
  )
}
