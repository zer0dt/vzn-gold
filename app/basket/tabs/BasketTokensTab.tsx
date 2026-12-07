'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, ExternalLink, Loader2 } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { Button } from '@/app/components/ui/button'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { useToast } from '@/app/hooks/use-toast'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'
import { listBrc100BasketOutputs } from '@/app/lib/brc100/baskets'
import { BRC100_TOKENS_BASKET } from '@/app/lib/brc100/constants'
import { syncVznUtxosToWalletBasket } from '@/app/lib/brc100/vzn-transfer'
import type { Bsv21UnspentUtxo } from '@/app/api/overlay/bsv21/unspent/route'

const ACTIVE_ORIGIN_ID = (process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID ?? '').trim()

function normalizeOutpointDot(outpoint: string): string {
  const trimmed = outpoint.trim().toLowerCase()
  const match = /^([0-9a-f]{64})[._:](\d+)$/.exec(trimmed)
  return match ? `${match[1]}.${match[2]}` : trimmed
}

export default function BasketTokensTab({
  isFetchingVznBalance,
  vznBalance,
  vznUtxoCount = null,
  ownerAddress,
  tokenAddresses = [],
}: {
  isFetchingVznBalance: boolean
  vznBalance: number
  vznUtxoCount?: number | null
  ownerAddress?: string | null
  tokenAddresses?: string[]
  onTransferred?: () => void
}) {
  const { toast } = useToast()
  const { data } = useNetworkStats()
  const symbol = data?.symbol ?? 'VZN'
  const ticker = formatTokenTicker(symbol)

  const [isExpanded, setIsExpanded] = useState(false)
  const [utxos, setUtxos] = useState<Bsv21UnspentUtxo[] | null>(null)
  const [isLoadingUtxos, setIsLoadingUtxos] = useState(false)
  const [utxoError, setUtxoError] = useState<string | null>(null)

  const [walletOutpoints, setWalletOutpoints] = useState<Set<string> | null>(null)
  const [isCheckingSync, setIsCheckingSync] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [isSyncingWallet, setIsSyncingWallet] = useState(false)
  const [syncProgress, setSyncProgress] = useState<string | null>(null)

  const ownAddressSet = useMemo(() => {
    return new Set([
      ...(ownerAddress ? [ownerAddress] : []),
      ...tokenAddresses.filter(Boolean),
    ])
  }, [ownerAddress, tokenAddresses])

  const queryAddressesKey = useMemo(() => {
    return Array.from(ownAddressSet).join(',')
  }, [ownAddressSet])

  const lastLoadedAddressesKeyRef = useRef<string | null>(null)

  const loadUnspent = useCallback(async (): Promise<Bsv21UnspentUtxo[] | null> => {
    if (!queryAddressesKey) return null
    setIsLoadingUtxos(true)
    setUtxoError(null)
    try {
      const res = await fetch(
        `/api/overlay/bsv21/unspent?address=${encodeURIComponent(queryAddressesKey)}`,
        { cache: 'no-store' }
      )
      const body = (await res.json().catch(() => ({}))) as {
        utxos?: Bsv21UnspentUtxo[]
        error?: string
      }
      if (!res.ok) {
        throw new Error(body.error || `Failed to load token UTXOs (${res.status})`)
      }
      const list = Array.isArray(body.utxos) ? body.utxos : []
      lastLoadedAddressesKeyRef.current = queryAddressesKey
      setUtxos(list)
      return list
    } catch (err) {
      setUtxoError(err instanceof Error ? err.message : 'Could not load token UTXOs')
      return null
    } finally {
      setIsLoadingUtxos(false)
    }
  }, [queryAddressesKey])

  const loadWalletSync = useCallback(async () => {
    setIsCheckingSync(true)
    setSyncError(null)
    try {
      const listing = await listBrc100BasketOutputs(BRC100_TOKENS_BASKET)
      const set = new Set<string>()
      for (const output of listing.outputs) {
        if (output.spendable === false) continue
        if (output.outpoint) {
          set.add(normalizeOutpointDot(output.outpoint))
        }
      }
      setWalletOutpoints(set)
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not read bsv21 basket')
    } finally {
      setIsCheckingSync(false)
    }
  }, [])

  useEffect(() => {
    if (!isExpanded || !queryAddressesKey) return
    if (
      (utxos === null || lastLoadedAddressesKeyRef.current !== queryAddressesKey) &&
      !isLoadingUtxos
    ) {
      void loadUnspent()
    }
    if (walletOutpoints === null && !isCheckingSync && !syncError) {
      void loadWalletSync()
    }
  }, [
    isExpanded,
    queryAddressesKey,
    utxos,
    isLoadingUtxos,
    walletOutpoints,
    isCheckingSync,
    syncError,
    loadUnspent,
    loadWalletSync,
  ])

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

  const unsyncedUtxos = useMemo(() => {
    if (!utxos || !walletOutpoints) return []
    return utxos.filter((u) => !walletOutpoints.has(normalizeOutpointDot(u.outpoint)))
  }, [utxos, walletOutpoints])

  const syncStats = useMemo(() => {
    if (!utxos || !walletOutpoints) return null
    const synced = utxos.length - unsyncedUtxos.length
    return {
      synced,
      total: utxos.length,
      allSynced: utxos.length > 0 && synced === utxos.length,
    }
  }, [utxos, walletOutpoints, unsyncedUtxos])

  const handleSyncToWallet = async () => {
    if (unsyncedUtxos.length === 0 || isSyncingWallet || !ACTIVE_ORIGIN_ID) return
    setIsSyncingWallet(true)
    setSyncProgress('Syncing…')
    try {
      const result = await syncVznUtxosToWalletBasket({
        utxos: unsyncedUtxos,
        originId: ACTIVE_ORIGIN_ID,
        sym: symbol,
        onStatus: setSyncProgress,
      })
      toast({
        title:
          result.failedCount === 0 ? 'Wallet Basket Synced' : 'Partial Wallet Sync',
        description:
          result.failedCount === 0
            ? `Synced ${result.syncedCount} ${ticker} UTXO${result.syncedCount === 1 ? '' : 's'} into your bsv21 basket.`
            : `Synced ${result.syncedCount}, ${result.failedCount} failed: ${result.errors[0] ?? ''}`,
        duration: 4500,
      })
      await loadWalletSync()
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Wallet Sync Failed',
        description: err instanceof Error ? err.message : 'Could not sync wallet basket',
        duration: 4500,
      })
    } finally {
      setIsSyncingWallet(false)
      setSyncProgress(null)
    }
  }

  return (
    <LiquidGlassCard className="rounded-3xl p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
          className="flex min-w-0 flex-1 items-center space-x-3 text-left focus-visible:outline-none"
        >
          <div className="flex h-16 w-16 shrink-0 items-center justify-center">
            <ThinkingOrb
              state="searching"
              size={64}
              speed={0.7}
              aria-label="Vision"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="font-nordwand text-base sm:text-lg font-bold tracking-tight text-foreground whitespace-nowrap">
                Vision
              </h3>
              <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                ({ticker})
              </span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-300 ease-out motion-reduce:transition-none ${isExpanded ? 'rotate-180' : ''
                  }`}
              />
            </div>
            <div className="mt-1 flex min-h-7 sm:min-h-8 items-center">
              {isFetchingVznBalance ? (
                <Loader2 className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400" />
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-baseline sm:gap-1.5">
                  <span className="font-bitcount text-xl sm:text-2xl leading-none font-normal tabular-nums text-foreground">
                    {vznBalance.toLocaleString()}
                  </span>
                  {(utxos !== null || vznUtxoCount !== null) && (() => {
                    const count = utxos !== null ? utxos.length : (vznUtxoCount ?? 0)
                    return (
                      <div className="mt-0.5 flex items-baseline gap-1.5 font-mono text-[11px] tabular-nums tracking-[0.08em] text-muted-foreground sm:mt-0">
                        <span aria-hidden="true" className="hidden sm:inline">
                          ·
                        </span>
                        <span>
                          {count} {count === 1 ? 'UTXO' : 'UTXOs'}
                        </span>
                      </div>
                    )
                  })()}
                </div>
              )}
            </div>
          </div>
        </button>

        <Button
          type="button"
          variant="outline"
          disabled
          title="Coming soon"
          className="vzn-liquid-glass-btn shrink-0 rounded-full px-4 sm:px-5 font-sans font-semibold text-foreground hover:text-foreground"
        >
          Send
        </Button>
      </div>

      <div
        aria-hidden={!isExpanded}
        inert={!isExpanded}
        className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
      >
        <div className="overflow-hidden">
          <div className="mt-3.5 space-y-2.5 border-t border-foreground/[0.08] pt-3.5 dark:border-white/[0.08]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {isCheckingSync ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/[0.04] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    Checking wallet basket…
                  </span>
                ) : syncStats ? (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] ${syncStats.allSynced
                        ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/35 dark:text-emerald-300'
                        : 'border-amber-500/35 bg-amber-400/15 text-amber-800 dark:border-amber-400/35 dark:text-amber-300'
                      }`}
                  >
                    {syncStats.allSynced ? (
                      <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-300" />
                    )}
                    {syncStats.total === 0
                      ? 'Basket synced'
                      : `${syncStats.synced}/${syncStats.total} in wallet basket`}
                  </span>
                ) : syncError ? (
                  <button
                    type="button"
                    onClick={() => void loadWalletSync()}
                    className="inline-flex items-center gap-1 rounded-full border border-foreground/15 bg-foreground/[0.04] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em] text-muted-foreground hover:text-foreground dark:border-white/15 dark:bg-white/[0.04]"
                  >
                    Check wallet sync
                  </button>
                ) : null}
              </div>

              {unsyncedUtxos.length > 0 ? (
                <button
                  type="button"
                  onClick={() => void handleSyncToWallet()}
                  disabled={isSyncingWallet}
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 disabled:opacity-55"
                >
                  {isSyncingWallet ? (
                    <>
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      <span>{syncProgress || 'Syncing…'}</span>
                    </>
                  ) : (
                    <span>Sync {unsyncedUtxos.length} to wallet</span>
                  )}
                </button>
              ) : null}
            </div>

            {isLoadingUtxos && utxos === null ? (
              <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 dark:text-amber-400" />
                <span>Loading {ticker} UTXOs…</span>
              </div>
            ) : utxoError ? (
              <p className="text-xs text-red-600 dark:text-red-400">{utxoError}</p>
            ) : !utxos || utxos.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No unspent {ticker} UTXOs found for this address.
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
                          <span>Transfers</span>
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
                      {group.utxos.map((utxo) => {
                        const inWallet = walletOutpoints
                          ? walletOutpoints.has(normalizeOutpointDot(utxo.outpoint))
                          : null
                        return (
                          <div
                            key={utxo.outpoint}
                            className="flex items-center justify-between gap-2 text-[11px]"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              {inWallet !== null && (
                                <span
                                  title={
                                    inWallet
                                      ? 'Internalized in your BRC-100 bsv21 basket'
                                      : 'On-chain at your address (not yet internalized in bsv21 basket)'
                                  }
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${inWallet
                                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:border-emerald-400/40 dark:text-emerald-300'
                                      : 'border-amber-500/40 bg-amber-400/15 text-amber-700 dark:border-amber-400/40 dark:text-amber-300'
                                    }`}
                                >
                                  {inWallet ? (
                                    <Check className="h-2.5 w-2.5 stroke-[2.5]" />
                                  ) : (
                                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-300" />
                                  )}
                                </span>
                              )}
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
                            </div>

                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                              +{utxo.amt.toLocaleString()}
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
    </LiquidGlassCard>
  )
}
