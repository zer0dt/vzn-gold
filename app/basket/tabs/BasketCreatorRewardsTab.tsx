'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, ExternalLink, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useToast } from '@/app/hooks/use-toast'
import { formatProfileDisplayName } from '@/app/lib/display-username'
import {
  fetchBrc100CreatorRewards,
  sweepCreatorRewardsToMainWallet,
  type CreatorRewardsSummary,
} from '@/app/lib/brc100/creator-rewards'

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
  const [isWithdrawDialogOpen, setIsWithdrawDialogOpen] = useState(false)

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
      setIsWithdrawDialogOpen(false)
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
  const estimatedSweepFee =
    utxoCount > 0 ? Math.max(100, Math.ceil(((10 + utxoCount * 149 + 34) / 1000) * 100)) : 0
  const estimatedNetSats = Math.max(0, totalSatoshis - estimatedSweepFee)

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

  return (
    <LiquidGlassCard className="rounded-3xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline-none"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/25 bg-amber-500/10 text-amber-600 dark:text-amber-300">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="font-nordwand text-base sm:text-lg font-bold tracking-tight text-foreground whitespace-nowrap">
                Creator Rewards
              </h3>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none ${
                  isExpanded ? 'rotate-180' : ''
                }`}
              />
            </div>
            <div className="mt-1 flex min-h-7 sm:min-h-8 items-center">
              {isLoading && !summary ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 dark:text-amber-400" />
                  <span>Loading…</span>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-baseline sm:gap-1.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-bitcount text-xl sm:text-2xl leading-none font-normal tabular-nums text-foreground">
                      {totalSatoshis.toLocaleString()}
                    </span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                      sats
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-[11px] tabular-nums tracking-[0.08em] text-muted-foreground sm:mt-0">
                    <span aria-hidden="true" className="hidden sm:inline">
                      ·
                    </span>
                    <span>${calculateUSDValue(totalSatoshis)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </button>

        <Button
          type="button"
          variant="outline"
          onClick={() => setIsWithdrawDialogOpen(true)}
          disabled={isLoading || isSweeping || utxoCount === 0}
          className="vzn-liquid-glass-btn shrink-0 rounded-full px-4 sm:px-5 font-sans font-semibold text-foreground hover:text-foreground focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0"
        >
          {isSweeping ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Withdrawing…</span>
            </>
          ) : (
            'Withdraw'
          )}
        </Button>
      </div>

      <div
        aria-hidden={!isExpanded}
        inert={!isExpanded}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${
          isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          <div className="mt-3.5 space-y-2.5 border-t border-foreground/[0.08] pt-3.5 dark:border-white/[0.08]">
            {utxoCount === 0 ? (
              <p className="text-xs text-muted-foreground">
                No pending creator payouts right now.
              </p>
            ) : (
              <div className="vzn-liquid-glass-inset divide-y divide-foreground/[0.08] overflow-hidden rounded-2xl dark:divide-white/[0.08]">
                {groupedByPost.map((group) => (
                  <div key={group.postTxid || 'unknown'} className="px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0 font-mono text-[11px] font-medium text-foreground">
                        {group.postTxid ? (
                          <Link
                            href={`/tx/${group.postTxid}`}
                            className="underline underline-offset-2 hover:text-amber-700 dark:hover:text-amber-300"
                          >
                            Post {group.postTxid.slice(0, 8)}…
                          </Link>
                        ) : (
                          <span>Post</span>
                        )}
                        <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                          ({group.utxos.length} {group.utxos.length === 1 ? 'mint' : 'mints'})
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-foreground">
                        +{group.totalSatoshis.toLocaleString()} sats
                      </span>
                    </div>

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
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {sweepStatus && !isWithdrawDialogOpen && (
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

      <Dialog
        open={isWithdrawDialogOpen}
        onOpenChange={(open) => {
          if (isSweeping) return
          setIsWithdrawDialogOpen(open)
        }}
      >
        <DialogContent
          liquidGlass
          closeDisabled={isSweeping}
          onInteractOutside={(e) => {
            if (isSweeping) e.preventDefault()
          }}
          onEscapeKeyDown={(e) => {
            if (isSweeping) e.preventDefault()
          }}
          className="gap-0 max-w-[420px] p-0"
        >
          <div className="p-6">
            <DialogHeader className="pb-4 pr-8 text-left">
              <DialogTitle className="font-nordwand text-2xl font-bold tracking-tight">
                Withdraw{' '}
                <span className="bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] bg-clip-text text-transparent dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">
                  Rewards
                </span>
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                Sweep your pending creator payouts (minus network fee) into your main wallet.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3">
              <div className="vzn-liquid-glass-inset space-y-2 rounded-2xl px-3.5 py-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    Payouts
                  </span>
                  <span className="font-mono font-medium tabular-nums text-foreground">
                    {utxoCount} {utxoCount === 1 ? 'payout' : 'payouts'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    Est. network fee
                  </span>
                  <span className="font-mono tabular-nums text-muted-foreground">
                    ~{estimatedSweepFee.toLocaleString()} sats
                  </span>
                </div>
                <div className="flex items-baseline justify-between border-t border-foreground/[0.08] pt-2 dark:border-white/[0.08]">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    Est. net total
                  </span>
                  <div className="text-right">
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      ~{estimatedNetSats.toLocaleString()}
                      <span className="ml-1 font-sans text-[11px] font-medium text-muted-foreground">
                        sats
                      </span>
                    </span>
                    <p className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      ${calculateUSDValue(estimatedNetSats)}
                    </p>
                  </div>
                </div>
              </div>

              {isSweeping && sweepStatus && (
                <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-2.5 text-xs text-muted-foreground">
                  <p className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 dark:text-amber-400" />
                    <span>{sweepStatus}</span>
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="border-t border-foreground/10 px-6 py-4 dark:border-white/10">
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setIsWithdrawDialogOpen(false)}
                disabled={isSweeping}
                className="vzn-liquid-glass-btn flex-1 rounded-full px-6 py-3 text-sm font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSweep()}
                disabled={isSweeping || utxoCount === 0}
                className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active flex-1 inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-55"
              >
                {isSweeping ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Withdrawing…</span>
                  </>
                ) : (
                  'Withdraw'
                )}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </LiquidGlassCard>
  )
}
