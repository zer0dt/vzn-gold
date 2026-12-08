'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ExternalLink, Loader2 } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'
import type { Bsv21UnspentUtxo } from '@/app/api/overlay/bsv21/unspent/route'

export default function BasketTokensTab({
  isFetchingVznBalance,
  vznBalance,
  ownerAddress,
}: {
  isFetchingVznBalance: boolean
  vznBalance: number
  ownerAddress?: string | null
}) {
  const { data } = useNetworkStats()
  const ticker = formatTokenTicker(data?.symbol ?? 'VZN')

  const [isExpanded, setIsExpanded] = useState(false)
  const [utxos, setUtxos] = useState<Bsv21UnspentUtxo[] | null>(null)
  const [isLoadingUtxos, setIsLoadingUtxos] = useState(false)
  const [utxoError, setUtxoError] = useState<string | null>(null)

  const canExpand = !isFetchingVznBalance && vznBalance > 0
  const effectiveExpanded = canExpand && isExpanded

  const loadUnspent = useCallback(async () => {
    if (!ownerAddress) return
    setIsLoadingUtxos(true)
    setUtxoError(null)
    try {
      const res = await fetch(
        `/api/overlay/bsv21/unspent?address=${encodeURIComponent(ownerAddress)}`,
        { cache: 'no-store' }
      )
      const body = (await res.json().catch(() => ({}))) as {
        utxos?: Bsv21UnspentUtxo[]
        error?: string
      }
      if (!res.ok) {
        throw new Error(body.error || `Failed to load token mints (${res.status})`)
      }
      setUtxos(Array.isArray(body.utxos) ? body.utxos : [])
    } catch (err) {
      setUtxoError(err instanceof Error ? err.message : 'Could not load token mints')
    } finally {
      setIsLoadingUtxos(false)
    }
  }, [ownerAddress])

  useEffect(() => {
    if (!effectiveExpanded || !ownerAddress) return
    if (utxos === null && !isLoadingUtxos) {
      void loadUnspent()
    }
  }, [effectiveExpanded, ownerAddress, utxos, isLoadingUtxos, loadUnspent])

  const groupedByPost = useMemo(() => {
    if (!utxos) return []
    const groups = new Map<
      string,
      { postTxid: string | null; totalAmt: number; utxos: Bsv21UnspentUtxo[] }
    >()
    for (const utxo of utxos) {
      const key = utxo.postTxid || '__other__'
      const existing = groups.get(key)
      if (existing) {
        existing.totalAmt += utxo.amt
        existing.utxos.push(utxo)
      } else {
        groups.set(key, {
          postTxid: utxo.postTxid,
          totalAmt: utxo.amt,
          utxos: [utxo],
        })
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.postTxid && !b.postTxid) return -1
      if (!a.postTxid && b.postTxid) return 1
      return b.totalAmt - a.totalAmt
    })
  }, [utxos])

  const headerContent = (
    <>
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-amber-500/25 bg-amber-500/10">
          <ThinkingOrb
            state="searching"
            size={64}
            speed={0.7}
            style={{ width: 32, height: 32 }}
            aria-label="Vision"
          />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h3 className="font-nordwand text-lg sm:text-xl font-bold tracking-tight text-foreground whitespace-nowrap">
              Vision
            </h3>
            {canExpand && (
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none ${effectiveExpanded ? 'rotate-180' : ''
                  }`}
              />
            )}
          </div>
          <p className="text-[11px] leading-snug text-muted-foreground">
            Token balance
          </p>
        </div>
      </div>

      <div className="shrink-0 text-right">
        {isFetchingVznBalance ? (
          <Loader2 className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400" />
        ) : (
          <div className="flex items-baseline justify-end gap-1.5">
            <span className="font-bitcount text-xl sm:text-2xl leading-none font-normal tabular-nums text-foreground">
              {vznBalance.toLocaleString()}
            </span>
            <span className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground">
              {ticker}
            </span>
          </div>
        )}
      </div>
    </>
  )

  return (
    <LiquidGlassCard className="rounded-3xl p-4 sm:p-5">
      {canExpand ? (
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={effectiveExpanded}
          className="flex w-full items-center justify-between gap-3 text-left focus-visible:outline-none"
        >
          {headerContent}
        </button>
      ) : (
        <div className="flex w-full items-center justify-between gap-3 text-left">
          {headerContent}
        </div>
      )}

      {canExpand && (
        <div
          aria-hidden={!effectiveExpanded}
          inert={!effectiveExpanded}
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${effectiveExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
        >
        <div className="overflow-hidden">
          <div className="mt-3.5 border-t border-foreground/[0.08] pt-3.5 dark:border-white/[0.08]">
            {isLoadingUtxos && utxos === null ? (
              <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 dark:text-amber-400" />
                <span>Loading {ticker} mints…</span>
              </div>
            ) : utxoError ? (
              <p className="text-xs text-red-600 dark:text-red-400">{utxoError}</p>
            ) : !utxos || utxos.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No unspent {ticker} mints found yet.
              </p>
            ) : (
              <div className="vzn-liquid-glass-inset max-h-64 divide-y divide-foreground/[0.08] overflow-y-auto rounded-2xl dark:divide-white/[0.08]">
                {groupedByPost.map((group) => (
                  <div key={group.postTxid || '__other__'} className="px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 font-mono text-[11px] font-medium text-foreground">
                        {group.postTxid ? (
                          <Link
                            href={`/tx/${group.postTxid}`}
                            className="underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-300"
                            title={`Open liked post ${group.postTxid}`}
                          >
                            Post {group.postTxid.slice(0, 8)}…
                          </Link>
                        ) : (
                          <span>Other</span>
                        )}
                        <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                          ({group.utxos.length} {group.utxos.length === 1 ? 'mint' : 'mints'})
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground">
                        +{group.totalAmt.toLocaleString()}{' '}
                        <span className="text-[10px] font-normal text-muted-foreground">
                          {ticker}
                        </span>
                      </span>
                    </div>

                    <div className="mt-1.5 space-y-1 border-l border-foreground/10 pl-2.5 dark:border-white/10">
                      {group.utxos.map((utxo) => (
                        <div
                          key={utxo.outpoint}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <a
                            href={`https://bananablocks.com/tx/${utxo.txid}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-w-0 items-center gap-1 font-mono text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                            title={`View mint tx ${utxo.txid} on BananaBlocks`}
                          >
                            <span className="truncate">
                              {utxo.txid.slice(0, 12)}…{utxo.txid.slice(-8)}
                            </span>
                            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                          </a>

                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                            +{utxo.amt.toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        </div>
      )}
    </LiquidGlassCard>
  )
}
