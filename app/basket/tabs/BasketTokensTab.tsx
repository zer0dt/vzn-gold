'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Check, ChevronDown, ExternalLink, Loader2, Search, Send, User, X } from 'lucide-react'
import { ThinkingOrb } from 'thinking-orbs'
import { Button } from '@/app/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useNetworkStats } from '@/app/hooks/use-network-stats'
import { useToast } from '@/app/hooks/use-toast'
import { formatTokenTicker } from '@/app/lib/formatTokenTicker'
import { listBrc100BasketOutputs } from '@/app/lib/brc100/baskets'
import { BRC100_TOKENS_BASKET } from '@/app/lib/brc100/constants'
import {
  sendVznTokens,
  syncVznUtxosToWalletBasket,
} from '@/app/lib/brc100/vzn-transfer'
import type { BapRecipientMatch } from '@/app/api/bap/resolve/route'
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
  onTransferred,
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

  // Send modal state
  const [isSendOpen, setIsSendOpen] = useState(false)
  const [isRecipientDropdownOpen, setIsRecipientDropdownOpen] = useState(false)
  const [recipientQuery, setRecipientQuery] = useState('')
  const [registeredProfiles, setRegisteredProfiles] = useState<BapRecipientMatch[]>([])
  const [isLoadingProfiles, setIsLoadingProfiles] = useState(false)
  const [recipientMatches, setRecipientMatches] = useState<BapRecipientMatch[]>([])
  const [isSearchingRecipient, setIsSearchingRecipient] = useState(false)
  const [selectedRecipient, setSelectedRecipient] = useState<BapRecipientMatch | null>(null)
  const [sendAmount, setSendAmount] = useState('')
  const [isSending, setIsSending] = useState(false)
  const [sendStatus, setSendStatus] = useState<string | null>(null)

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

  // Load registered BAP profiles when Send modal opens
  useEffect(() => {
    if (!isSendOpen) return
    let cancelled = false
    setIsLoadingProfiles(true)
    fetch('/api/bap/resolve', { cache: 'no-store' })
      .then((res) => res.json().catch(() => ({})))
      .then((body: { matches?: BapRecipientMatch[] }) => {
        if (cancelled) return
        const list = (Array.isArray(body.matches) ? body.matches : []).filter(
          (p) => !ownAddressSet.has(p.address)
        )
        setRegisteredProfiles(list)
      })
      .catch(() => {
        if (!cancelled) setRegisteredProfiles([])
      })
      .finally(() => {
        if (!cancelled) setIsLoadingProfiles(false)
      })
    return () => {
      cancelled = true
    }
  }, [isSendOpen, ownAddressSet])

  // Debounced BAP profile filter/search inside dropdown
  useEffect(() => {
    if (!isSendOpen || !isRecipientDropdownOpen) return
    const q = recipientQuery.trim()
    if (!q) {
      setRecipientMatches(registeredProfiles)
      setIsSearchingRecipient(false)
      return
    }

    const needle = q.replace(/^@+/, '').toLowerCase()
    const localFiltered = registeredProfiles.filter(
      (p) =>
        p.bapId.toLowerCase().includes(needle) ||
        p.name?.toLowerCase().includes(needle)
    )
    setRecipientMatches(localFiltered)

    if (q.length < 2) {
      setIsSearchingRecipient(localFiltered.length === 0)
      return
    }

    let cancelled = false
    if (localFiltered.length === 0) {
      setIsSearchingRecipient(true)
    }
    const timer = window.setTimeout(async () => {
      setIsSearchingRecipient(true)
      try {
        const res = await fetch(`/api/bap/resolve?q=${encodeURIComponent(q)}`, {
          cache: 'no-store',
        })
        const body = (await res.json().catch(() => ({}))) as {
          matches?: BapRecipientMatch[]
        }
        if (!cancelled) {
          const list = (Array.isArray(body.matches) ? body.matches : []).filter(
            (p) => !ownAddressSet.has(p.address)
          )
          setRecipientMatches(list)
        }
      } catch {
        // keep localFiltered
      } finally {
        if (!cancelled) setIsSearchingRecipient(false)
      }
    }, 500)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [isSendOpen, isRecipientDropdownOpen, recipientQuery, registeredProfiles, ownAddressSet])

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

  const parsedSendAmount = Number.parseInt(sendAmount.replace(/,/g, ''), 10)
  const canSubmitSend =
    Boolean(selectedRecipient?.address) &&
    Boolean(ownerAddress) &&
    Boolean(ACTIVE_ORIGIN_ID) &&
    Number.isFinite(parsedSendAmount) &&
    parsedSendAmount > 0 &&
    parsedSendAmount <= vznBalance &&
    !isSending

  const handleConfirmSend = async () => {
    if (!canSubmitSend || !selectedRecipient || !ownerAddress) return
    setIsSending(true)
    setSendStatus('Loading token UTXOs…')
    try {
      const freshUtxos = (await loadUnspent()) ?? utxos ?? []
      const result = await sendVznTokens({
        recipientAddress: selectedRecipient.address,
        amount: parsedSendAmount,
        utxos: freshUtxos,
        ownerAddress,
        originId: ACTIVE_ORIGIN_ID,
        sym: symbol,
        onStatus: setSendStatus,
      })
      toast({
        title: `Sent ${result.amount.toLocaleString()} ${ticker}`,
        description: selectedRecipient.name
          ? `Delivered to ${selectedRecipient.name} (${result.txid.slice(0, 10)}…)`
          : `Broadcast ${result.txid.slice(0, 10)}…`,
        duration: 5000,
      })
      setIsSendOpen(false)
      setIsRecipientDropdownOpen(false)
      setSendAmount('')
      setRecipientQuery('')
      setSelectedRecipient(null)
      setRecipientMatches([])
      await loadUnspent()
      await loadWalletSync()
      onTransferred?.()
    } catch (err) {
      toast({
        variant: 'destructive',
        title: 'Transfer Failed',
        description: err instanceof Error ? err.message : 'Could not send tokens',
        duration: 5000,
      })
    } finally {
      setIsSending(false)
      setSendStatus(null)
    }
  }

  return (
    <>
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
            onClick={() => setIsSendOpen(true)}
            disabled={isFetchingVznBalance || vznBalance <= 0 || !ownerAddress}
            className="vzn-liquid-glass-btn shrink-0 rounded-full px-4 sm:px-5 font-sans font-semibold text-foreground hover:text-foreground focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0"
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

      <Dialog
        open={isSendOpen}
        onOpenChange={(open) => {
          if (isSending) return
          setIsSendOpen(open)
          if (!open) {
            setSendStatus(null)
            setIsRecipientDropdownOpen(false)
          }
        }}
      >
        <DialogContent
          liquidGlass
          closeDisabled={isSending}
          onInteractOutside={(e) => {
            if (isSending) e.preventDefault()
          }}
          onEscapeKeyDown={(e) => {
            if (isSending) e.preventDefault()
          }}
          className="sm:max-w-[440px] w-[92vw] rounded-3xl p-0 overflow-hidden"
        >
          <div className="flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 border-b border-foreground/10 dark:border-white/10">
              <DialogHeader>
                <DialogTitle className="font-nordwand text-lg font-bold tracking-tight">
                  Send {ticker}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Send {ticker} tokens to a registered BAP profile.
                </DialogDescription>
              </DialogHeader>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {/* Recipient BAP profile combobox */}
              <div className="space-y-2">
                <Label
                  htmlFor="vzn-recipient-search"
                  className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
                >
                  Recipient BAP profile
                </Label>

                {selectedRecipient ? (
                  <div className="vzn-liquid-glass-inset flex items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      {selectedRecipient.avatar ? (
                        <img
                          src={selectedRecipient.avatar}
                          alt={selectedRecipient.name || selectedRecipient.bapId}
                          className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-amber-400/45 shadow-sm"
                        />
                      ) : (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-amber-500/30 bg-amber-400/15 text-amber-800 dark:border-amber-400/30 dark:text-amber-300">
                          <User className="h-4 w-4" />
                        </span>
                      )}
                      <div className="min-w-0">
                        {selectedRecipient.name ? (
                          <>
                            <p className="truncate text-sm font-semibold leading-tight text-foreground">
                              {selectedRecipient.name}
                            </p>
                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                              {selectedRecipient.bapId}
                            </p>
                          </>
                        ) : (
                          <p className="truncate font-mono text-xs font-medium text-foreground">
                            {selectedRecipient.bapId}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isSending}
                      onClick={() => {
                        setSelectedRecipient(null)
                        setRecipientQuery('')
                        setIsRecipientDropdownOpen(true)
                      }}
                      aria-label="Change recipient"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground dark:hover:bg-white/10 disabled:opacity-50"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="relative flex items-center">
                      <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-muted-foreground/75" />
                      <Input
                        id="vzn-recipient-search"
                        value={recipientQuery}
                        onFocus={() => setIsRecipientDropdownOpen(true)}
                        onChange={(e) => {
                          setRecipientQuery(e.target.value)
                          setIsRecipientDropdownOpen(true)
                        }}
                        placeholder={
                          isLoadingProfiles
                            ? 'Loading BAP profiles…'
                            : 'Search BAP profile name or ID…'
                        }
                        disabled={isSending}
                        autoComplete="off"
                        className="vzn-liquid-glass-input h-11 rounded-2xl pl-10 pr-9 text-sm text-foreground placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-amber-400/35 focus-visible:ring-offset-0"
                      />
                      {recipientQuery ? (
                        <button
                          type="button"
                          onClick={() => setRecipientQuery('')}
                          aria-label="Clear search"
                          className="absolute right-2.5 flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-foreground/10 hover:text-foreground dark:hover:bg-white/10"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>

                    {(() => {
                      const hasQuery = recipientQuery.trim().length > 0
                      const showDropdown =
                        isRecipientDropdownOpen &&
                        (isLoadingProfiles ||
                          isSearchingRecipient ||
                          recipientMatches.length > 0 ||
                          hasQuery)
                      return (
                        <div
                          aria-hidden={!showDropdown}
                          inert={!showDropdown}
                          className={`grid transition-[grid-template-rows,opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                            showDropdown
                              ? 'grid-rows-[1fr] opacity-100 translate-y-0'
                              : 'grid-rows-[0fr] opacity-0 -translate-y-1'
                          }`}
                        >
                          <div className="overflow-hidden">
                            <div className="vzn-liquid-glass-inset rounded-2xl p-1.5">
                              {isLoadingProfiles || isSearchingRecipient ? (
                                <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 dark:text-amber-400" />
                                  <span>Loading profiles…</span>
                                </div>
                              ) : recipientMatches.length === 0 && hasQuery ? (
                                <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                                  No matching BAP profiles found.
                                </p>
                              ) : recipientMatches.length > 0 ? (
                                <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
                                  {recipientMatches.map((match) => (
                                    <button
                                      key={match.bapId}
                                      type="button"
                                      onClick={() => {
                                        setSelectedRecipient(match)
                                        setIsRecipientDropdownOpen(false)
                                        setRecipientQuery('')
                                      }}
                                      className="flex w-full items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left transition-all duration-200 hover:border-foreground/[0.08] hover:bg-white/55 dark:hover:border-white/[0.08] dark:hover:bg-white/[0.06]"
                                    >
                                      {match.avatar ? (
                                        <img
                                          src={match.avatar}
                                          alt={match.name || match.bapId}
                                          className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-foreground/10 dark:ring-white/15"
                                        />
                                      ) : (
                                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-foreground/10 bg-foreground/5 text-muted-foreground dark:border-white/10 dark:bg-white/5">
                                          <User className="h-3.5 w-3.5" />
                                        </span>
                                      )}
                                      <div className="min-w-0 flex-1">
                                        {match.name ? (
                                          <>
                                            <p className="truncate text-xs font-semibold text-foreground">
                                              {match.name}
                                            </p>
                                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                                              {match.bapId}
                                            </p>
                                          </>
                                        ) : (
                                          <p className="truncate font-mono text-xs font-medium text-foreground">
                                            {match.bapId}
                                          </p>
                                        )}
                                      </div>
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      )
                    })()}
                  </>
                )}
              </div>

              {/* Amount */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label
                    htmlFor="vzn-send-amount"
                    className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
                  >
                    Amount ({ticker})
                  </Label>
                  <button
                    type="button"
                    disabled={isSending || vznBalance <= 0}
                    onClick={() => setSendAmount(vznBalance.toLocaleString())}
                    className="font-mono text-[10px] uppercase tracking-[0.12em] text-amber-700 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200 disabled:opacity-50"
                  >
                    Max ({vznBalance.toLocaleString()})
                  </button>
                </div>
                <Input
                  id="vzn-send-amount"
                  inputMode="numeric"
                  value={sendAmount}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^\d]/g, '')
                    setSendAmount(digits ? Number.parseInt(digits, 10).toLocaleString() : '')
                  }}
                  placeholder="0"
                  disabled={isSending}
                  className="vzn-liquid-glass-input h-11 rounded-2xl px-3.5 font-mono text-sm tabular-nums text-foreground focus-visible:ring-2 focus-visible:ring-amber-400/35 focus-visible:ring-offset-0"
                />
                {Number.isFinite(parsedSendAmount) && parsedSendAmount > vznBalance ? (
                  <p className="text-xs text-red-600 dark:text-red-400">
                    Exceeds available balance ({vznBalance.toLocaleString()} {ticker}).
                  </p>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Small network fee is funded from your default BRC-100 wallet
                  </p>
                )}
              </div>

              {sendStatus ? (
                <div className="vzn-liquid-glass-inset flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  <span>{sendStatus}</span>
                </div>
              ) : null}
            </div>

            <div className="px-6 py-4 border-t border-foreground/10 dark:border-white/10">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsSendOpen(false)}
                  disabled={isSending}
                  className="vzn-liquid-glass-btn flex-1 rounded-full px-5 py-2.5 text-sm font-semibold text-foreground hover:text-foreground disabled:opacity-55"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmSend()}
                  disabled={!canSubmitSend}
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active inline-flex flex-1 items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 disabled:pointer-events-none disabled:opacity-55"
                >
                  {isSending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Sending…</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>Send {ticker}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
