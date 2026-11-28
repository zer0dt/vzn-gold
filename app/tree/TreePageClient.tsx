'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, GitFork, Loader2, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/app/components/ui/button'
import { ModeToggle } from '@/app/components/ui/mode-toggle'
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

  useEffect(() => {
    if (!originId) return
    const source = new EventSource('/api/overlay/minters/stream')
    let rebuildTimer: ReturnType<typeof setTimeout> | null = null

    const handleOutpoint = (event: MessageEvent<string>) => {
      const [txid, vout] = event.data.trim().toLowerCase().split('.')
      if (!txid || !/^[0-9a-f]{64}$/.test(txid) || vout === undefined) return
      // The overlay replays recent events on connect; only outputs the tree lacks are news.
      if (knownOutputIdsRef.current.has(`${txid}_${vout}`)) return

      setRealtimeTxids((current) => new Set(current).add(txid))
      if (rebuildTimer) clearTimeout(rebuildTimer)
      rebuildTimer = setTimeout(() => void refreshTree(), STREAM_REBUILD_DEBOUNCE_MS)
    }

    source.addEventListener(`id:${originId}`, handleOutpoint)
    return () => {
      if (rebuildTimer) clearTimeout(rebuildTimer)
      source.removeEventListener(`id:${originId}`, handleOutpoint)
      source.close()
    }
  }, [originId, refreshTree])

  return (
    <div className="min-h-dvh">
      <header className="border-b border-border/70 bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex min-h-14 max-w-[1800px] flex-wrap items-center justify-between gap-y-2 px-3 py-2 sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <Button
              asChild
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0 rounded-full sm:h-10 sm:w-10"
            >
              <Link href="/" aria-label="Back to VZN.gold">
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <GitFork className="h-4 w-4 shrink-0 text-primary" />
                <h1 className="truncate font-nordwand text-base font-bold tracking-tight sm:text-lg">
                  LockLikeMintBSV21Parallel (LLM21)
                </h1>
              </div>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {originId ? shortOrigin(originId) : 'Origin not configured'} - $VZN
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-5">
            {query.data && (
              <div className="hidden items-center gap-5 text-xs sm:flex">
                <span>
                  <strong className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    {query.data.stats.likedBranchCount}
                  </strong>{' '}
                  <span className="text-muted-foreground">likes</span>
                </span>
                <span>
                  <strong className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {query.data.stats.liveOutputCount}
                  </strong>{' '}
                  <span className="text-muted-foreground">live minters</span>
                </span>
                <span>
                  <strong className="font-mono font-semibold">{query.data.stats.maxDepth}</strong>{' '}
                  <span className="text-muted-foreground">generations</span>
                </span>
              </div>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 rounded-full transition-transform active:scale-95 sm:h-9 sm:w-9"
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
            <ModeToggle className="h-11 w-11 rounded-full sm:h-9 sm:w-9" />
          </div>

          {query.data && (
            <div className="grid w-full grid-cols-3 border-t border-border/60 pt-2 text-center text-[11px] sm:hidden">
              <span>
                <strong className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                  {query.data.stats.likedBranchCount}
                </strong>{' '}
                <span className="text-muted-foreground">likes</span>
              </span>
              <span>
                <strong className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                  {query.data.stats.liveOutputCount}
                </strong>{' '}
                <span className="text-muted-foreground">live</span>
              </span>
              <span>
                <strong className="font-mono font-semibold">{query.data.stats.maxDepth}</strong>{' '}
                <span className="text-muted-foreground">generations</span>
              </span>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1800px] py-2 sm:py-5 lg:px-6">
        {!originId ? (
          <div className="mx-4 mt-20 max-w-xl border border-border bg-background p-6 lg:mx-auto">
            <h2 className="font-nordwand font-bold text-xl">Origin ID is not configured</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Set NEXT_PUBLIC_LLM21_ORIGIN_ID and restart the application.
            </p>
          </div>
        ) : query.isPending ? (
          <div className="flex min-h-[65dvh] items-center justify-center gap-3 text-sm text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            Loading $VZN tree…
          </div>
        ) : query.isError ? (
          <div className="mx-4 mt-20 max-w-xl border border-border bg-background p-6 lg:mx-auto">
            <h2 className="font-nordwand font-bold text-xl">The tree could not be reconstructed</h2>
            <p className="mt-2 text-sm text-muted-foreground">{query.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-5"
              onClick={() => void refreshTree()}
            >
              <RefreshCw className="mr-2 h-3.5 w-3.5" />
              Try again
            </Button>
          </div>
        ) : query.data ? (
          <FractalTransactionTree tree={query.data} realtimeTxids={realtimeTxids} />
        ) : null}
      </main>
    </div>
  )
}
