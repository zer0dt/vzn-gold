'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ExternalLink, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Skeleton } from '@/app/components/ui/skeleton'
import { useToast } from '@/app/hooks/use-toast'
import { formatProfileDisplayName } from '@/app/lib/display-username'
import {
  fetchBrc100CreatorRewards,
  sweepCreatorRewardsToMainWallet,
  type CreatorRewardsSummary,
} from '@/app/lib/brc100/creator-rewards'
import { formatBasketUsd, formatCompactBasketAmount } from '../format-fiat'

export default function BasketCreatorRewardsTab({
  calculateUSDValue,
  onSwept,
}: {
  calculateUSDValue: (sats: number) => string
  onSwept?: () => void
}) {
  const { toast } = useToast()
  const [summary, setSummary] = useState<CreatorRewardsSummary | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isSweeping, setIsSweeping] = useState(false)
  const [sweepStatus, setSweepStatus] = useState<string | null>(null)
  const [lastSweepTxid, setLastSweepTxid] = useState<string | null>(null)
  const [isExpanded, setIsExpanded] = useState(false)
  const [expandedPosts, setExpandedPosts] = useState<Record<string, boolean>>({})
  const [showFiat, setShowFiat] = useState(false)
  const [isConfirmingWithdraw, setIsConfirmingWithdraw] = useState(false)

  useEffect(() => {
    if (!isConfirmingWithdraw) return
    const timer = window.setTimeout(() => {
      setIsConfirmingWithdraw(false)
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [isConfirmingWithdraw])

  const loadRewards = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const result = await fetchBrc100CreatorRewards()
      setSummary(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load creator rewards')
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadRewards()
  }, [loadRewards])

  const handleSweep = async () => {
    if (!summary || summary.utxos.length === 0 || isSweeping) return
    setIsConfirmingWithdraw(false)
    setIsSweeping(true)
    setSweepStatus('Preparing withdrawal…')
    setLastSweepTxid(null)
    try {
      const result = await sweepCreatorRewardsToMainWallet(summary.utxos, (status) => {
        setSweepStatus(status)
      })
      setLastSweepTxid(result.txid)
      toast({
        title: result.internalized ? 'Creator Rewards Withdrawn' : 'Withdrawal Broadcast',
        description: result.internalized
          ? `Withdrew ${result.outputSatoshis.toLocaleString()} sats (${result.inputCount} payout${result.inputCount === 1 ? '' : 's'}) into your wallet.`
          : `Broadcast ${result.txid.slice(0, 10)}… (${result.outputSatoshis.toLocaleString()} sats), but wallet internalization needs retry.`,
        duration: 5000,
      })
      await loadRewards()
      onSwept?.()
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Withdrawal Failed',
        description: err instanceof Error ? err.message : 'Could not withdraw creator rewards',
        duration: 5000,
      })
    } finally {
      setIsSweeping(false)
      setSweepStatus(null)
    }
  }

  const totalSatoshis = summary?.totalSatoshis ?? 0
  const utxoCount = summary?.utxoCount ?? 0
  const canExpand = totalSatoshis > 0 && utxoCount > 0
  const effectiveExpanded = canExpand && isExpanded

  const toggleExpanded = () => {
    setIsExpanded((prev) => {
      if (prev) setIsConfirmingWithdraw(false)
      return !prev
    })
  }

  const togglePost = (key: string) => {
    setExpandedPosts((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  const groupedByPost = useMemo(() => {
    const groups = new Map<
      string,
      {
        postTxid: string
        totalSatoshis: number
        latestBlockHeight: number
        utxos: NonNullable<CreatorRewardsSummary['utxos']>
      }
    >()
    for (const utxo of summary?.utxos ?? []) {
      const key = utxo.postTxid || 'unknown'
      const existing = groups.get(key)
      if (existing) {
        existing.totalSatoshis += utxo.satoshis
        existing.latestBlockHeight = Math.max(existing.latestBlockHeight, utxo.blockHeight)
        existing.utxos.push(utxo)
      } else {
        groups.set(key, {
          postTxid: utxo.postTxid,
          totalSatoshis: utxo.satoshis,
          latestBlockHeight: utxo.blockHeight,
          utxos: [utxo],
        })
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (b.totalSatoshis !== a.totalSatoshis) return b.totalSatoshis - a.totalSatoshis
      return b.latestBlockHeight - a.latestBlockHeight
    })
  }, [summary?.utxos])

  const usd = formatBasketUsd(calculateUSDValue(totalSatoshis))
  const exactSatoshisLabel = totalSatoshis.toLocaleString('en-US')
  const compactSatoshisLabel = formatCompactBasketAmount(totalSatoshis)

  const titleContent = (
    <>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300">
        <Sparkles className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="flex h-7 items-center gap-1.5">
          <h3 className="font-nordwand text-base sm:text-xl leading-7 font-bold tracking-tight text-foreground whitespace-nowrap">
            Creator Rewards
          </h3>
          {canExpand && (
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none ${
                effectiveExpanded ? 'rotate-180' : ''
              }`}
            />
          )}
        </div>
      </div>
    </>
  )

  return (
    <LiquidGlassCard className="rounded-3xl p-4 sm:p-5">
      <div className="flex w-full items-center justify-between gap-2 sm:gap-4">
        {canExpand ? (
          <button
            type="button"
            onClick={toggleExpanded}
            aria-expanded={effectiveExpanded}
            className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
          >
            {titleContent}
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
            {titleContent}
          </div>
        )}

        <div className="flex h-6 shrink-0 items-center justify-end text-right">
          {isLoading && !summary ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading creator rewards"
              className="flex items-center justify-end gap-1.5"
            >
              <span className="sr-only">Loading creator rewards…</span>
              <Skeleton className="h-5 sm:h-6 w-20 rounded-full" />
              <Skeleton className="h-3 w-7 rounded-full" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowFiat((prev) => !prev)}
              aria-pressed={showFiat}
              aria-label={
                showFiat
                  ? `Showing ${usd.exact} USD. Switch to satoshis`
                  : `Showing ${totalSatoshis.toLocaleString()} sats. Switch to USD`
              }
              title={
                showFiat
                  ? `${totalSatoshis.toLocaleString()} sats — click to show sats`
                  : `${usd.exact} — click to show USD`
              }
              className="flex cursor-pointer items-baseline justify-end gap-1.5 rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
            >
              {showFiat ? (
                <>
                  <span className="font-bitcount text-lg sm:text-2xl leading-none font-normal tabular-nums text-foreground">
                    {usd.exact}
                  </span>
                  <span className="font-mono text-[11px] leading-none tracking-[0.06em] text-muted-foreground">
                    USD
                  </span>
                </>
              ) : (
                <>
                  <span className="font-bitcount text-lg sm:text-2xl leading-none font-normal tabular-nums text-foreground">
                    <span className="sm:hidden">{compactSatoshisLabel}</span>
                    <span className="hidden sm:inline">{exactSatoshisLabel}</span>
                  </span>
                  <span className="font-mono text-[11px] leading-none tracking-[0.06em] text-muted-foreground">
                    sats
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {canExpand && (
        <div
          aria-hidden={!effectiveExpanded}
          inert={!effectiveExpanded}
          className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
            effectiveExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="overflow-hidden">
            <div className="mt-3.5 space-y-3 border-t border-foreground/[0.08] pt-3.5 dark:border-white/[0.08]">
              {utxoCount === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No pending creator payouts right now.
                </p>
              ) : (
                <div className="vzn-liquid-glass-inset max-h-64 divide-y divide-foreground/[0.08] overflow-y-auto rounded-2xl dark:divide-white/[0.08]">
                  {groupedByPost.map((group) => {
                    const groupKey = group.postTxid || 'unknown'
                    const isPostExpanded = Boolean(expandedPosts[groupKey])
                    return (
                      <div key={groupKey} className="px-3.5 py-2.5">
                        <div className="flex items-center gap-2">
                          {group.postTxid ? (
                            <Link
                              href={`/tx/${group.postTxid}`}
                              className="shrink-0 font-mono text-[11px] font-medium text-foreground underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-300"
                            >
                              Post {group.postTxid.slice(0, 8)}…
                            </Link>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => togglePost(groupKey)}
                            aria-expanded={isPostExpanded}
                            className="group flex min-w-0 flex-1 items-center justify-between gap-2 text-left focus-visible:outline-none"
                          >
                            <span className="min-w-0 truncate font-mono text-[10px] font-normal text-muted-foreground">
                              {!group.postTxid ? (
                                <span className="mr-1.5 text-[11px] font-medium text-foreground">
                                  Post
                                </span>
                              ) : null}
                              ({group.utxos.length} {group.utxos.length === 1 ? 'mint' : 'mints'})
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5">
                              <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                                +{group.totalSatoshis.toLocaleString()} sats
                              </span>
                              <ChevronDown
                                className={`h-3.5 w-3.5 text-muted-foreground transition-transform duration-200 ease-out group-hover:text-foreground motion-reduce:transition-none ${
                                  isPostExpanded ? 'rotate-180' : ''
                                }`}
                              />
                            </span>
                          </button>
                        </div>

                        <div
                          aria-hidden={!isPostExpanded}
                          inert={!isPostExpanded}
                          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${
                            isPostExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="mt-1.5 space-y-1 border-l border-foreground/10 pl-2.5 dark:border-white/10">
                              {group.utxos.map((utxo) => {
                                const lockerLabel = formatProfileDisplayName(utxo.lockerName, {
                                  bapId: utxo.lockerBapId,
                                  fallback:
                                    utxo.lockerBapId ||
                                    (utxo.lockerAddress
                                      ? `${utxo.lockerAddress.slice(0, 6)}…${utxo.lockerAddress.slice(-4)}`
                                      : 'Locker'),
                                })
                                return (
                                  <div
                                    key={`${utxo.txid}:${utxo.vout}`}
                                    className="flex items-center justify-between gap-2 text-[11px]"
                                  >
                                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                                      {utxo.lockerBapId ? (
                                        <Link
                                          href={`/bap/${encodeURIComponent(utxo.lockerBapId)}`}
                                          className="truncate font-mono text-foreground hover:text-amber-700 dark:hover:text-amber-300"
                                          title={utxo.lockerBapId}
                                        >
                                          {lockerLabel}
                                        </Link>
                                      ) : (
                                        <span className="truncate font-mono text-foreground">
                                          {lockerLabel}
                                        </span>
                                      )}
                                      <a
                                        href={`https://bananablocks.com/tx/${utxo.txid}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-0.5 font-mono text-[10px] text-muted-foreground underline underline-offset-2 hover:text-foreground"
                                      >
                                        <span>{utxo.txid.slice(0, 6)}…</span>
                                        <ExternalLink className="h-2.5 w-2.5" />
                                      </a>
                                      <span className="font-mono text-[10px] text-muted-foreground">
                                        {utxo.blockHeight > 0
                                          ? `#${utxo.blockHeight.toLocaleString()}`
                                          : 'Mempool'}
                                      </span>
                                    </div>
                                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                                      +{utxo.satoshis.toLocaleString()}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (isConfirmingWithdraw) {
                      void handleSweep()
                    } else {
                      setIsConfirmingWithdraw(true)
                    }
                  }}
                  onBlur={() => setIsConfirmingWithdraw(false)}
                  disabled={isLoading || isSweeping || utxoCount === 0}
                  className={`vzn-liquid-glass-btn h-8 shrink-0 rounded-full px-5 font-sans text-xs font-semibold focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 ${
                    isConfirmingWithdraw && !isSweeping
                      ? 'vzn-liquid-glass-btn-active text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200'
                      : 'text-foreground hover:text-foreground'
                  }`}
                >
                  {isSweeping ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Withdrawing…</span>
                    </>
                  ) : isConfirmingWithdraw ? (
                    'Confirm'
                  ) : (
                    'Withdraw'
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {sweepStatus && (
        <p className="mt-2.5 font-mono text-[11px] text-amber-700 dark:text-amber-300">
          {sweepStatus}
        </p>
      )}

      {error && (
        <p className="mt-2.5 text-xs text-destructive">
          {error}
        </p>
      )}

      {lastSweepTxid && (
        <div className="mt-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
          Withdrawn to wallet:{' '}
          <a
            href={`https://bananablocks.com/tx/${lastSweepTxid}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono underline underline-offset-2"
          >
            {lastSweepTxid.slice(0, 12)}…
          </a>
        </div>
      )}
    </LiquidGlassCard>
  )
}
