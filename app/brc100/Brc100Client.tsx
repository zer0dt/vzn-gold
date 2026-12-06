'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Wallet,
} from 'lucide-react'
import type { WalletOutput } from '@bsv/sdk'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { useToast } from '@/app/hooks/use-toast'
import { useWallet } from '@/app/hooks/use-wallet'
import { useVznContractConfig } from '@/app/hooks/use-vzn-contract-config'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { mintFundingOutputSatoshis } from '@/app/lib/mint-funding'
import {
  listBrc100BasketOutputs,
  parseOutpoint,
  type Brc100BasketListing,
} from '@/app/lib/brc100/baskets'
import {
  BRC100_FUNDING_BASKET,
  BRC100_LOCKS_BASKET,
} from '@/app/lib/brc100/constants'
import {
  abortBrc100Action,
  directSweepWocUtxosToMainWallet,
  getPendingDirectSweepInternalizations,
  listBrc100SweepActions,
  retryDirectSweepInternalize,
  type PendingDirectSweepRecord,
  type SweepActionRecord,
} from '@/app/lib/brc100/funding'
import {
  findUnbroadcastBasketOutputs,
  importMintByTxid,
  internalizeFundingOutputs,
  internalizeLockOnlyByTxid,
  relinquishBasketOutputs,
  relinquishStaleFundingOutputs,
  type AppBasketOutputEntry,
} from '@/app/lib/brc100/internalize'
import { wocTxUrl } from '@/app/lib/explorer'
import {
  formatBlocksToTime,
  formatSatsAbbreviated,
  formatShortTxid,
} from '@/app/lib/utils'

type BasketState = {
  funding: Brc100BasketListing | null
  locks: Brc100BasketListing | null
}

type ActiveTab = 'unlockable' | 'locked' | 'funding'

type UntrackedWocUtxo = {
  txid: string
  vout: number
  satoshis: number
  outpoint: string
}

type ReconcileScanResult = {
  scannedAt: number
  wocTotalSats: number
  untrackedOnChain: UntrackedWocUtxo[]
  staleInBasket: WalletOutput[]
}

type MissingOverlayLock = {
  txid: string
  postTxid: string
  satsAmount: number
  unlockHeight: number
  status: 'locked' | 'unlockable'
}

type OverlayLocksScanResult = {
  scannedAt: number
  overlayActiveCount: number
  overlayActiveSats: number
  overlayUnlockableCount: number
  overlayUnlockableSats: number
  basketTotalCount: number
  missingLocks: MissingOverlayLock[]
}

type ParsedLockOutput = {
  output: WalletOutput
  txid: string | null
  vout: number | null
  unlockHeight: number | undefined
  blocksRemaining: number | null
  isUnlockable: boolean
  isStillLocked: boolean
  instructions: unknown
}

const BAD_LOCK_TOKEN_IDS = new Set(
  (process.env.NEXT_PUBLIC_BAD_LOCK_TOKEN_ID ?? '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean)
)

function parseCustomInstructions(raw?: string): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function isBadLockOutput(output: WalletOutput, instructions: unknown): boolean {
  if (BAD_LOCK_TOKEN_IDS.size === 0) return false
  if (
    instructions &&
    typeof instructions === 'object' &&
    'tokenId' in instructions
  ) {
    const tokenId = String(
      (instructions as { tokenId?: unknown }).tokenId ?? ''
    )
      .trim()
      .toLowerCase()
    if (tokenId && BAD_LOCK_TOKEN_IDS.has(tokenId)) return true
  }
  for (const tag of output.tags ?? []) {
    const match = /^token:(.+)$/i.exec(tag)
    if (match && BAD_LOCK_TOKEN_IDS.has(match[1].trim().toLowerCase())) {
      return true
    }
  }
  return false
}

function parseUnlockHeight(
  instructions: unknown,
  tags?: string[]
): number | undefined {
  if (
    instructions &&
    typeof instructions === 'object' &&
    'unlockHeight' in instructions
  ) {
    const value = Number((instructions as { unlockHeight?: unknown }).unlockHeight)
    if (Number.isFinite(value) && value > 0) return Math.floor(value)
  }
  for (const tag of tags ?? []) {
    const match = /^height:(\d+)$/i.exec(tag)
    if (match) return Number(match[1])
  }
  return undefined
}

function classifyLockOutput(
  output: WalletOutput,
  blockHeight: number | null | undefined
): ParsedLockOutput {
  const parsed = parseOutpoint(output.outpoint)
  const instructions = parseCustomInstructions(output.customInstructions)
  const unlockHeight = parseUnlockHeight(instructions, output.tags)
  const hasHeight = typeof blockHeight === 'number' && blockHeight > 0

  if (typeof unlockHeight === 'number') {
    if (!hasHeight) {
      return {
        output,
        txid: parsed?.txid ?? null,
        vout: parsed?.vout ?? null,
        unlockHeight,
        blocksRemaining: null,
        isUnlockable: false,
        isStillLocked: true,
        instructions,
      }
    }
    if (blockHeight < unlockHeight) {
      return {
        output,
        txid: parsed?.txid ?? null,
        vout: parsed?.vout ?? null,
        unlockHeight,
        blocksRemaining: unlockHeight - blockHeight,
        isUnlockable: false,
        isStillLocked: true,
        instructions,
      }
    }
    return {
      output,
      txid: parsed?.txid ?? null,
      vout: parsed?.vout ?? null,
      unlockHeight,
      blocksRemaining: 0,
      isUnlockable: Boolean(output.spendable),
      isStillLocked: false,
      instructions,
    }
  }

  return {
    output,
    txid: parsed?.txid ?? null,
    vout: parsed?.vout ?? null,
    unlockHeight: undefined,
    blocksRemaining: null,
    isUnlockable: Boolean(output.spendable),
    isStillLocked: !output.spendable,
    instructions,
  }
}

function LockOutputRow({
  item,
  onCopy,
  onUnlock,
  isUnlockingThis,
  isAnyUnlocking,
}: {
  item: ParsedLockOutput
  onCopy: (text: string, label: string) => void
  onUnlock?: (item: ParsedLockOutput) => void
  isUnlockingThis?: boolean
  isAnyUnlocking?: boolean
}) {
  const { output, txid, vout, unlockHeight, blocksRemaining, isUnlockable, instructions } =
    item

  return (
    <div className="rounded-2xl border border-foreground/[0.08] bg-white/45 p-3.5 space-y-2.5 backdrop-blur-sm dark:border-white/[0.08] dark:bg-white/[0.04]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-sm font-semibold tabular-nums">
              {output.satoshis.toLocaleString()}{' '}
              <span className="text-[11px] font-sans font-medium text-muted-foreground">
                sats
              </span>
            </p>
            {isUnlockable ? (
              <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-300">
                Ready to unlock
              </span>
            ) : typeof blocksRemaining === 'number' && blocksRemaining > 0 ? (
              <span className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-amber-800 dark:text-amber-300">
                {formatBlocksToTime(blocksRemaining)} · {blocksRemaining.toLocaleString()} blk
                {blocksRemaining === 1 ? '' : 's'}
              </span>
            ) : typeof unlockHeight === 'number' ? (
              <span className="rounded-full border border-foreground/10 bg-foreground/[0.05] px-2 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground dark:border-white/10 dark:bg-white/[0.06]">
                Unlocks #{unlockHeight.toLocaleString()}
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
            {txid !== null && vout !== null ? (
              <a
                href={wocTxUrl(txid)}
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
              >
                {formatShortTxid(txid, { headChars: 8, tailChars: 8 })}.{vout}
              </a>
            ) : (
              <span className="font-mono break-all">{output.outpoint}</span>
            )}
            {typeof unlockHeight === 'number' ? (
              <span className="font-mono text-[11px] text-muted-foreground/80 tabular-nums">
                height #{unlockHeight.toLocaleString()}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isUnlockable && onUnlock ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isAnyUnlocking || !txid}
              onClick={() => onUnlock(item)}
              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-8 rounded-full px-3 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
            >
              {isUnlockingThis ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Unlocking…
                </>
              ) : (
                <>
                  <LockOpen className="mr-1.5 h-3.5 w-3.5" />
                  Unlock
                </>
              )}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            className="vzn-liquid-glass-btn h-8 w-8 shrink-0 rounded-full text-foreground/80 hover:text-foreground"
            title="Copy outpoint"
            onClick={() => onCopy(output.outpoint, 'Outpoint')}
          >
            <Copy className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {instructions || output.tags?.length || output.labels?.length ? (
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/80 hover:text-foreground transition-colors">
            <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
            Details
          </summary>
          <div className="mt-2 space-y-2">
            {instructions ? (
              <pre className="overflow-x-auto rounded-xl border border-foreground/[0.07] bg-foreground/[0.03] p-2.5 font-mono text-[10px] leading-relaxed text-muted-foreground dark:border-white/[0.08] dark:bg-black/25">
                {typeof instructions === 'string'
                  ? instructions
                  : JSON.stringify(instructions, null, 2)}
              </pre>
            ) : null}
            {output.tags?.length || output.labels?.length ? (
              <div className="flex flex-wrap gap-1.5">
                {output.tags?.map((tag) => (
                  <span
                    key={`tag-${tag}`}
                    className="rounded-full border border-foreground/10 bg-white/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]"
                  >
                    #{tag}
                  </span>
                ))}
                {output.labels?.map((label) => (
                  <span
                    key={`label-${label}`}
                    className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] text-amber-800 dark:text-amber-300"
                  >
                    {label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  )
}

function FundingOutputRow({
  output,
  onCopy,
}: {
  output: WalletOutput
  onCopy: (text: string, label: string) => void
}) {
  const parsed = parseOutpoint(output.outpoint)
  const instructions = parseCustomInstructions(output.customInstructions)

  return (
    <div className="rounded-2xl border border-foreground/[0.08] bg-white/45 p-3.5 space-y-2 backdrop-blur-sm dark:border-white/[0.08] dark:bg-white/[0.04]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-sm font-semibold tabular-nums">
              {output.satoshis.toLocaleString()}{' '}
              <span className="text-[11px] font-sans font-medium text-muted-foreground">
                sats
              </span>
            </p>
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] ${output.spendable
                ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-foreground/10 bg-foreground/[0.05] text-muted-foreground dark:border-white/10 dark:bg-white/[0.06]'
                }`}
            >
              {output.spendable ? 'spendable' : 'unspendable'}
            </span>
          </div>
          {parsed ? (
            <a
              href={wocTxUrl(parsed.txid)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-xs text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors break-all"
            >
              {formatShortTxid(parsed.txid, { headChars: 8, tailChars: 8 })}.
              {parsed.vout}
            </a>
          ) : (
            <p className="font-mono text-xs text-muted-foreground break-all">
              {output.outpoint}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="vzn-liquid-glass-btn h-8 w-8 shrink-0 rounded-full text-foreground/80 hover:text-foreground"
          title="Copy outpoint"
          onClick={() => onCopy(output.outpoint, 'Outpoint')}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>

      {instructions || output.tags?.length || output.labels?.length ? (
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/80 hover:text-foreground transition-colors">
            <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
            Details
          </summary>
          <div className="mt-2 space-y-2">
            {instructions ? (
              <pre className="overflow-x-auto rounded-xl border border-foreground/[0.07] bg-foreground/[0.03] p-2.5 font-mono text-[10px] leading-relaxed text-muted-foreground dark:border-white/[0.08] dark:bg-black/25">
                {typeof instructions === 'string'
                  ? instructions
                  : JSON.stringify(instructions, null, 2)}
              </pre>
            ) : null}
            {output.tags?.length || output.labels?.length ? (
              <div className="flex flex-wrap gap-1.5">
                {output.tags?.map((tag) => (
                  <span
                    key={`tag-${tag}`}
                    className="rounded-full border border-foreground/10 bg-white/40 px-2 py-0.5 font-mono text-[10px] text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]"
                  >
                    #{tag}
                  </span>
                ))}
                {output.labels?.map((label) => (
                  <span
                    key={`label-${label}`}
                    className="rounded-full border border-amber-400/35 bg-amber-400/10 px-2 py-0.5 font-mono text-[10px] text-amber-800 dark:text-amber-300"
                  >
                    {label}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  )
}

export default function Brc100Client() {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const { blockHeight } = useBlockHeightContext()
  const {
    isWalletInitialized,
    walletAddress,
    isConnectingBrc100,
    isRestoringBrc100,
    connectBrc100,
    fetchDetailedBalance,
    sweepMintFundingToDefault,
  } = useWallet()

  const [baskets, setBaskets] = useState<BasketState>({
    funding: null,
    locks: null,
  })
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<ActiveTab>('funding')
  const [showAllLocked, setShowAllLocked] = useState(false)
  const [showAllFunding, setShowAllFunding] = useState(false)
  const [showAdvancedTools, setShowAdvancedTools] = useState(false)
  const hasAutoSelectedTabRef = useRef(false)
  const [unlockingTarget, setUnlockingTarget] = useState<string | null>(null)
  const [unlockStep, setUnlockStep] = useState<string | null>(null)
  const [isScanningWoc, setIsScanningWoc] = useState(false)
  const [reconcileScan, setReconcileScan] = useState<ReconcileScanResult | null>(null)
  const [reconcileBusy, setReconcileBusy] = useState<string | null>(null)
  const [pendingDirectSweeps, setPendingDirectSweeps] = useState<
    PendingDirectSweepRecord[]
  >([])
  const [sweepChangeBusy, setSweepChangeBusy] = useState<string | null>(null)
  const [sweepActions, setSweepActions] = useState<SweepActionRecord[] | null>(null)
  const { contractSats, contractServiceFeeSats } = useVznContractConfig(true)
  const mintOutputSatoshis =
    typeof contractSats === 'number' &&
      contractSats > 0 &&
      typeof contractServiceFeeSats === 'number'
      ? mintFundingOutputSatoshis(contractSats, contractServiceFeeSats)
      : null
  const [isLoadingSweeps, setIsLoadingSweeps] = useState(false)
  const [sweepActionBusyKey, setSweepActionBusyKey] = useState<string | null>(null)
  const [manualAbortRef, setManualAbortRef] = useState('')
  const [importTxid, setImportTxid] = useState('')
  const [isImporting, setIsImporting] = useState(false)
  const [isScanningOverlayLocks, setIsScanningOverlayLocks] = useState(false)
  const [overlayLocksScan, setOverlayLocksScan] =
    useState<OverlayLocksScanResult | null>(null)
  const [importLockBusyKey, setImportLockBusyKey] = useState<string | null>(null)
  const [importLockProgress, setImportLockProgress] = useState<string | null>(null)
  const [isScanningGhosts, setIsScanningGhosts] = useState(false)
  const [ghostScanResult, setGhostScanResult] = useState<{
    ghosts: AppBasketOutputEntry[]
    checkedTxids: number
    totalOutputs: number
    errors: string[]
  } | null>(null)
  const [relinquishBusyKey, setRelinquishBusyKey] = useState<string | null>(null)

  const loadBaskets = useCallback(async () => {
    setIsLoading(true)
    setError(null)
    try {
      const [funding, locks] = await Promise.all([
        listBrc100BasketOutputs(BRC100_FUNDING_BASKET),
        listBrc100BasketOutputs(BRC100_LOCKS_BASKET).catch((locksError) => {
          // Empty / not-yet-permitted locks basket shouldn't blank the page.
          console.warn('[brc100] locks basket list failed:', locksError)
          return {
            basket: BRC100_LOCKS_BASKET,
            totalOutputs: 0,
            outputs: [],
            satoshis: 0,
            spendableOutputs: [],
            spendableSatoshis: 0,
          } satisfies Brc100BasketListing
        }),
      ])
      setBaskets({ funding, locks })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message)
      setBaskets({ funding: null, locks: null })
      console.warn('[brc100] list baskets failed:', err)
    } finally {
      setIsLoading(false)
    }
  }, [])

  const loadSweepActions = useCallback(
    async (opts?: { silent?: boolean }) => {
      setIsLoadingSweeps(true)
      try {
        const actions = await listBrc100SweepActions()
        setSweepActions(actions)
      } catch (err) {
        console.warn('[brc100] list sweep actions failed:', err)
        if (!opts?.silent) {
          toast({
            variant: 'destructive',
            title: 'Could not load sweep actions',
            description: err instanceof Error ? err.message : String(err),
            duration: 3500,
          })
        }
      } finally {
        setIsLoadingSweeps(false)
      }
    },
    [toast]
  )

  useEffect(() => {
    setPendingDirectSweeps(getPendingDirectSweepInternalizations())
    if (!isWalletInitialized) return
    void loadBaskets()

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void loadBaskets()
      }
    }
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleFocus)
    return () => {
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleFocus)
    }
  }, [isWalletInitialized, loadBaskets])

  useEffect(() => {
    if (showAdvancedTools && isWalletInitialized && sweepActions === null) {
      void loadSweepActions({ silent: true })
    }
  }, [showAdvancedTools, isWalletInitialized, sweepActions, loadSweepActions])

  const { unlockableLocks, stillLockedLocks, unlockableSats, stillLockedSats } =
    useMemo(() => {
      const classified = (baskets.locks?.outputs ?? [])
        .map((output) => classifyLockOutput(output, blockHeight))
        .filter((item) => !isBadLockOutput(item.output, item.instructions))

      const unlockable = classified
        .filter((item) => item.isUnlockable)
        .sort((a, b) => (a.unlockHeight ?? 0) - (b.unlockHeight ?? 0))

      const locked = classified
        .filter((item) => item.isStillLocked)
        .sort(
          (a, b) =>
            (a.unlockHeight ?? Number.MAX_SAFE_INTEGER) -
            (b.unlockHeight ?? Number.MAX_SAFE_INTEGER)
        )

      return {
        unlockableLocks: unlockable,
        stillLockedLocks: locked,
        unlockableSats: unlockable.reduce(
          (sum, item) => sum + item.output.satoshis,
          0
        ),
        stillLockedSats: locked.reduce(
          (sum, item) => sum + item.output.satoshis,
          0
        ),
      }
    }, [baskets.locks, blockHeight])

  // Keep default tab on Basket / Funding unless the user clicks another tab.

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      toast({ description: `${label} copied`, duration: 1500 })
    })
  }

  const handleUnlockItems = async (
    items: ParsedLockOutput[],
    targetKey: string
  ) => {
    const candidates = items
      .filter((item): item is ParsedLockOutput & { txid: string } =>
        Boolean(item.txid && item.txid.length === 64)
      )
      .map((item) => ({
        txid: item.txid,
        unlockHeight: item.unlockHeight,
        satsAmount: item.output.satoshis,
      }))

    if (candidates.length === 0) {
      toast({
        variant: 'destructive',
        description: 'No unlockable UTXOs found',
        duration: 2500,
      })
      return
    }

    const outpointByTxid = new Map(
      items
        .filter((item) => item.txid)
        .map((item) => [item.txid!.toLowerCase(), item.output.outpoint])
    )

    setUnlockingTarget(targetKey)
    setUnlockStep('Checking & signing…')

    try {
      const { unlockCoinsBatchBrc100, LOCK_LIKE_MINT_LOCK_VOUT } = await import(
        '@/app/lib/unlockCoins'
      )

      const { rawtx, details } = await unlockCoinsBatchBrc100(
        candidates,
        (event) => {
          if (event.phase === 'fetch_complete') {
            setUnlockStep(
              `Fetched ${event.fetchedTxids}/${event.totalTxids}…`
            )
          } else if (event.phase === 'spent_check_complete') {
            setUnlockStep(
              `Verified ${event.checkedOutpoints}/${event.totalOutpoints}…`
            )
          } else if (event.phase === 'inputs_ready') {
            setUnlockStep(`Signing ${event.validInputs} input${event.validInputs === 1 ? '' : 's'}…`)
          } else if (event.phase === 'signing_progress') {
            setUnlockStep(
              `Signing ${event.signedInputs}/${event.inputCount}…`
            )
          }
        }
      )

      // If any selected locks were already spent on-chain, drop them from the locks basket.
      if (!rawtx || details.inputCount === 0) {
        if (details.spentTxids.length > 0) {
          setUnlockStep('Cleaning already-spent locks…')
          const { getBrc100WalletClient } = await import('@/app/lib/brc100/client')
          const wallet = getBrc100WalletClient()
          await wallet.connectToSubstrate()
          for (const spentTxid of details.spentTxids) {
            const outpoint =
              outpointByTxid.get(spentTxid.toLowerCase()) ??
              `${spentTxid}.${LOCK_LIKE_MINT_LOCK_VOUT}`
            try {
              await wallet.relinquishOutput({
                basket: BRC100_LOCKS_BASKET,
                output: outpoint,
              })
            } catch {
              // ignore relinquish errors for already-removed outputs
            }
          }
          await Promise.all([
            loadBaskets(),
            fetchDetailedBalance(),
            queryClient.invalidateQueries({ queryKey: ['likes'] }),
          ])
          toast({
            title: 'Basket cleaned',
            description: `${details.spentTxids.length} lock${details.spentTxids.length === 1 ? ' was' : 's were'} already spent on-chain and removed.`,
            duration: 3500,
          })
          return
        }

        throw new Error('No valid unlockable inputs found on-chain')
      }

      setUnlockStep('Broadcasting…')
      const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim() || ''
      const overlayBsv21Parents = originId
        ? details.includedTxids.map((txid) => ({ originId, txid }))
        : []

      const beefRes = await fetch('/api/beef-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawtx,
          knownTxids: details.includedTxids,
          overlayBsv21Parents,
          broadcastArc: true,
        }),
      })

      if (!beefRes.ok) {
        const errBody = await beefRes.json().catch(() => ({}))
        throw new Error(
          typeof errBody.error === 'string'
            ? errBody.error
            : `Broadcast failed (${beefRes.status})`
        )
      }

      const broadcastJson = (await beefRes.json()) as { txid?: string }
      const unlockTxid = broadcastJson.txid?.trim() || details.txid

      setUnlockStep('Adding to basket balance…')
      const { finalizeBrc100Unlock } = await import('@/app/lib/brc100/internalize')
      const spentLockOutpoints = details.includedTxids.map(
        (txid) =>
          outpointByTxid.get(txid.toLowerCase()) ??
          `${txid}.${LOCK_LIKE_MINT_LOCK_VOUT}`
      )

      const basketResult = await finalizeBrc100Unlock({
        rawtx,
        spentLockOutpoints,
        receiveOutputIndex: 0,
      })

      await Promise.all([
        loadBaskets(),
        fetchDetailedBalance(),
        queryClient.invalidateQueries({ queryKey: ['likes'] }),
      ])

      toast({
        title: 'Unlocked into Basket',
        description: basketResult.internalized
          ? `${details.outputSatoshis.toLocaleString()} sats added to your Basket balance (${formatShortTxid(unlockTxid, { headChars: 6, tailChars: 6 })}).`
          : `Unlocked ${details.outputSatoshis.toLocaleString()} sats on-chain (${formatShortTxid(unlockTxid, { headChars: 6, tailChars: 6 })}).`,
        duration: 4500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] unlock failed:', err)
      toast({
        variant: 'destructive',
        title: 'Unlock failed',
        description: message,
        duration: 4500,
      })
    } finally {
      setUnlockingTarget(null)
      setUnlockStep(null)
    }
  }

  const handleScanWoc = useCallback(
    async (fundingOverride?: Brc100BasketListing | null) => {
      if (!walletAddress) {
        toast({
          variant: 'destructive',
          description: 'Funding address not ready yet',
          duration: 2500,
        })
        return
      }
      setIsScanningWoc(true)
      try {
        const [wocRes, currentFunding] = await Promise.all([
          fetch(
            `/api/woc/address-balance?address=${encodeURIComponent(walletAddress)}`
          ),
          fundingOverride
            ? Promise.resolve(fundingOverride)
            : listBrc100BasketOutputs(BRC100_FUNDING_BASKET),
        ])

        const payload = (await wocRes.json().catch(() => ({}))) as {
          error?: string
          all?: {
            result?: Array<{
              tx_hash?: string
              txid?: string
              tx_pos?: number
              vout?: number
              value?: number
              satoshis?: number
              isSpentInMempoolTx?: boolean
            }>
          }
        }
        if (!wocRes.ok) {
          throw new Error(payload.error || `WhatsOnChain lookup failed (${wocRes.status})`)
        }

        const wocUnspent: UntrackedWocUtxo[] = (payload.all?.result ?? [])
          .filter((row) => !row.isSpentInMempoolTx)
          .map((row) => {
            const txid = (row.tx_hash || row.txid || '').trim().toLowerCase()
            const vout = Number(row.tx_pos ?? row.vout ?? -1)
            const satoshis = Number(row.value ?? row.satoshis ?? 0)
            return {
              txid,
              vout,
              satoshis,
              outpoint: `${txid}.${vout}`,
            }
          })
          .filter(
            (row) =>
              /^[0-9a-f]{64}$/.test(row.txid) &&
              Number.isInteger(row.vout) &&
              row.vout >= 0
          )

        const wocOutpointSet = new Set(wocUnspent.map((u) => u.outpoint))
        const basketOutpointSet = new Set(
          currentFunding.outputs
            .map((output) => {
              const parsed = parseOutpoint(output.outpoint)
              return parsed ? `${parsed.txid.toLowerCase()}.${parsed.vout}` : null
            })
            .filter((v): v is string => Boolean(v))
        )

        const untrackedOnChain = wocUnspent.filter(
          (u) => !basketOutpointSet.has(u.outpoint)
        )
        const staleInBasket = currentFunding.outputs.filter((output) => {
          const parsed = parseOutpoint(output.outpoint)
          if (!parsed) return false
          return !wocOutpointSet.has(`${parsed.txid.toLowerCase()}.${parsed.vout}`)
        })

        setReconcileScan({
          scannedAt: Date.now(),
          wocTotalSats: wocUnspent.reduce((sum, u) => sum + u.satoshis, 0),
          untrackedOnChain,
          staleInBasket,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.warn('[brc100] WOC reconcile scan failed:', err)
        toast({
          variant: 'destructive',
          title: 'Scan failed',
          description: message,
          duration: 3500,
        })
      } finally {
        setIsScanningWoc(false)
      }
    },
    [walletAddress, toast]
  )

  const handleReconcileInternalize = async (andSweep: boolean) => {
    if (!reconcileScan) return
    const { untrackedOnChain, staleInBasket } = reconcileScan
    if (untrackedOnChain.length === 0 && !andSweep) return

    setReconcileBusy('Internalizing UTXOs…')
    try {
      let internalizedCount = 0
      if (untrackedOnChain.length > 0) {
        const result = await internalizeFundingOutputs(
          untrackedOnChain,
          (done, total) => {
            setReconcileBusy(`Internalizing tx ${done}/${total}…`)
          }
        )
        internalizedCount = result.internalizedOutpoints.length
        if (result.errors.length > 0 && internalizedCount === 0) {
          throw new Error(result.errors[0])
        }
      }

      if (andSweep && staleInBasket.length > 0) {
        setReconcileBusy('Removing stale basket outputs…')
        await relinquishStaleFundingOutputs(
          staleInBasket.map((output) => output.outpoint)
        )
      }

      if (andSweep) {
        setReconcileBusy('Sweeping funding basket to main wallet…')
        const sweepTxid = await sweepMintFundingToDefault()
        await Promise.all([
          loadBaskets(),
          loadSweepActions({ silent: true }),
          fetchDetailedBalance(),
        ])
        await handleScanWoc()
        if (sweepTxid) {
          toast({
            title: 'Cleaned up & swept',
            description: `Internalized ${internalizedCount} UTXO${internalizedCount === 1 ? '' : 's'} and swept to main wallet (${formatShortTxid(sweepTxid, { headChars: 6, tailChars: 6 })}).`,
            duration: 4500,
          })
        }
        return
      }

      await Promise.all([loadBaskets(), fetchDetailedBalance()])
      await handleScanWoc()
      toast({
        title: 'Basket updated',
        description: `Internalized ${internalizedCount} on-chain UTXO${internalizedCount === 1 ? '' : 's'} into your Basket balance.`,
        duration: 3500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] reconcile internalize/sweep failed:', err)
      toast({
        variant: 'destructive',
        title: andSweep ? 'Internalize & sweep failed' : 'Internalize failed',
        description: message,
        duration: 4500,
      })
    } finally {
      setReconcileBusy(null)
    }
  }

  const handleDirectSweepToMainWallet = async () => {
    if (!reconcileScan || reconcileScan.untrackedOnChain.length === 0) return

    setReconcileBusy('Preparing direct sweep…')
    try {
      const result = await directSweepWocUtxosToMainWallet(
        reconcileScan.untrackedOnChain,
        (status) => setReconcileBusy(status)
      )
      setPendingDirectSweeps(getPendingDirectSweepInternalizations())
      await Promise.all([
        loadBaskets(),
        loadSweepActions({ silent: true }),
        fetchDetailedBalance(),
      ])
      await handleScanWoc()

      if (result.internalized) {
        toast({
          title: 'Swept to Main Wallet',
          description: `${result.outputSatoshis.toLocaleString()} sats credited to your main BRC-100 wallet (${formatShortTxid(result.txid, { headChars: 8, tailChars: 8 })}, fee ${result.feeSatoshis} sats).`,
          duration: 5500,
        })
      } else {
        toast({
          title: 'Broadcast succeeded — finish crediting wallet',
          description:
            result.internalizeError ||
            `Tx ${formatShortTxid(result.txid, { headChars: 8, tailChars: 8 })} is on-chain. Click Retry credit below to add it to your wallet balance.`,
          duration: 6000,
        })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] direct sweep failed:', err)
      toast({
        variant: 'destructive',
        title: 'Direct sweep failed',
        description: message,
        duration: 5500,
      })
    } finally {
      setReconcileBusy(null)
    }
  }

  const handleRetryPendingDirectSweep = async (
    record: PendingDirectSweepRecord
  ) => {
    setReconcileBusy('Crediting main wallet…')
    try {
      await retryDirectSweepInternalize(record)
      setPendingDirectSweeps(getPendingDirectSweepInternalizations())
      await Promise.all([loadBaskets(), fetchDetailedBalance()])
      toast({
        title: 'Main wallet credited',
        description: `${record.satoshis.toLocaleString()} sats added to your main BRC-100 wallet.`,
        duration: 4500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast({
        variant: 'destructive',
        title: 'Credit failed',
        description: message,
        duration: 4500,
      })
    } finally {
      setReconcileBusy(null)
    }
  }

  const handleCleanStaleBasketOutputs = async () => {
    if (!reconcileScan || reconcileScan.staleInBasket.length === 0) return
    setReconcileBusy('Removing stale outputs…')
    try {
      const { relinquished, errors } = await relinquishStaleFundingOutputs(
        reconcileScan.staleInBasket.map((o) => o.outpoint)
      )
      await Promise.all([loadBaskets(), fetchDetailedBalance()])
      await handleScanWoc()
      if (errors.length > 0 && relinquished.length === 0) {
        throw new Error(errors[0])
      }
      toast({
        title: 'Stale outputs removed',
        description: `Cleaned ${relinquished.length} already-spent output${relinquished.length === 1 ? '' : 's'} from your funding basket.`,
        duration: 3500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast({
        variant: 'destructive',
        title: 'Cleanup failed',
        description: message,
        duration: 4000,
      })
    } finally {
      setReconcileBusy(null)
    }
  }

  const handleAbortSweepAction = async (reference: string, key: string) => {
    setSweepActionBusyKey(key)
    try {
      const { aborted } = await abortBrc100Action(reference)
      await Promise.all([
        loadSweepActions({ silent: true }),
        loadBaskets(),
        fetchDetailedBalance(),
      ])
      if (aborted) {
        toast({
          title: 'Sweep action aborted',
          description:
            'The pending sweep was cancelled and its inputs were released back to your basket.',
          duration: 4000,
        })
      } else {
        toast({
          title: 'Action already on-chain',
          description:
            'Wallet refused to abort because this transaction was confirmed on-chain.',
          duration: 4000,
        })
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] abort sweep action failed:', err)
      toast({
        variant: 'destructive',
        title: 'Abort failed',
        description: message,
        duration: 4500,
      })
    } finally {
      setSweepActionBusyKey(null)
    }
  }

  const handleAbortAllPendingSweeps = async () => {
    const abortable = (sweepActions ?? []).filter(
      (action) => action.isPendingOrFailed && action.reference
    )
    if (abortable.length === 0) return

    setSweepActionBusyKey('__abort_all__')
    let abortedCount = 0
    const errors: string[] = []
    try {
      for (const action of abortable) {
        if (!action.reference) continue
        try {
          const res = await abortBrc100Action(action.reference)
          if (res.aborted) abortedCount += 1
        } catch (err) {
          errors.push(
            `${action.txid.slice(0, 8)}…: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      }
      await Promise.all([
        loadSweepActions({ silent: true }),
        loadBaskets(),
        fetchDetailedBalance(),
      ])
      if (abortedCount > 0) {
        toast({
          title: `Aborted ${abortedCount} sweep action${abortedCount === 1 ? '' : 's'}`,
          description:
            errors.length > 0
              ? `${errors.length} could not be aborted: ${errors[0]}`
              : 'Inputs were released back to your funding basket.',
          duration: 4500,
        })
      } else if (errors.length > 0) {
        toast({
          variant: 'destructive',
          title: 'Abort failed',
          description: errors[0],
          duration: 4500,
        })
      }
    } finally {
      setSweepActionBusyKey(null)
    }
  }

  const handlePushSweepToArc = async (action: SweepActionRecord) => {
    if (!action.reconstructedRawTx) return
    setSweepActionBusyKey(`push:${action.txid}`)
    try {
      const res = await fetch('/api/beef-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawtx: action.reconstructedRawTx,
          knownTxids: action.knownInputTxids,
          broadcastArc: true,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        txid?: string
        error?: string
        status?: string
      }
      if (!res.ok) {
        throw new Error(body.error || `ARC rejected broadcast (${res.status})`)
      }
      await Promise.all([
        loadSweepActions({ silent: true }),
        loadBaskets(),
        fetchDetailedBalance(),
      ])
      toast({
        title: 'Broadcast accepted',
        description: `Tx ${formatShortTxid(body.txid || action.txid, { headChars: 8, tailChars: 8 })} pushed to the network.`,
        duration: 4500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] push sweep to network failed:', err)
      toast({
        variant: 'destructive',
        title: 'Broadcast rejected',
        description: message,
        duration: 6000,
      })
    } finally {
      setSweepActionBusyKey(null)
    }
  }

  const handleManualAbortSubmit = async () => {
    const ref = manualAbortRef.trim()
    if (!ref) return
    await handleAbortSweepAction(ref, '__manual_abort__')
    setManualAbortRef('')
  }

  const handleImportMint = async () => {
    const txid = importTxid.trim()
    if (!txid) {
      toast({
        variant: 'destructive',
        description: 'Paste a LockLikeMint transaction id',
        duration: 2500,
      })
      return
    }

    setIsImporting(true)
    try {
      const result = await importMintByTxid(txid)
      if (!result.internalized) {
        throw new Error(
          result.errors[0] || 'Wallet did not accept the internalization'
        )
      }
      toast({
        description: `Imported lock vout ${result.lockOutputIndex}${typeof result.changeOutputIndex === 'number'
          ? ` + change vout ${result.changeOutputIndex}`
          : ''
          } (${result.lockAmount.toLocaleString()} sats)`,
        duration: 3500,
      })
      setImportTxid('')
      await Promise.all([loadBaskets(), fetchDetailedBalance()])
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] import mint failed:', err)
      toast({
        variant: 'destructive',
        title: 'Import failed',
        description: message,
        duration: 4000,
      })
    } finally {
      setIsImporting(false)
    }
  }

  const handleScanOverlayLocks = async () => {
    if (blockHeight <= 0) {
      toast({
        variant: 'destructive',
        description: 'Wait for current block height before scanning overlay locks.',
        duration: 3000,
      })
      return
    }
    setIsScanningOverlayLocks(true)
    try {
      type VaultLockRow = {
        txid: string
        post_txid?: string
        sats_amount: number
        unlock_height: number
      }
      type VaultLocksApiResponse = {
        likes?: VaultLockRow[]
        totalSatsLocked?: number
        error?: string
      }

      const [activeRes, unlockableRes, freshLocksBasket] = await Promise.all([
        fetch(`/api/overlay/vault-locks?tab=active&block_height=${blockHeight}`, {
          cache: 'no-store',
        }),
        fetch(
          `/api/overlay/vault-locks?tab=unlockable&block_height=${blockHeight}`,
          { cache: 'no-store' }
        ),
        listBrc100BasketOutputs(BRC100_LOCKS_BASKET),
      ])

      const activeBody = (await activeRes.json().catch(() => ({}))) as VaultLocksApiResponse
      const unlockableBody = (await unlockableRes
        .json()
        .catch(() => ({}))) as VaultLocksApiResponse

      if (!activeRes.ok) {
        throw new Error(
          activeBody.error || `Overlay active locks lookup failed (${activeRes.status})`
        )
      }
      if (!unlockableRes.ok) {
        throw new Error(
          unlockableBody.error ||
            `Overlay unlockable locks lookup failed (${unlockableRes.status})`
        )
      }

      setBaskets((prev) => ({ ...prev, locks: freshLocksBasket }))

      const trackedTxids = new Set<string>()
      for (const output of freshLocksBasket.outputs) {
        const parsed = parseOutpoint(output.outpoint)
        if (parsed?.txid) trackedTxids.add(parsed.txid.toLowerCase())
      }

      const activeLikes = activeBody.likes ?? []
      const unlockableLikes = unlockableBody.likes ?? []
      const seenMissing = new Set<string>()
      const missingLocks: MissingOverlayLock[] = []

      for (const row of unlockableLikes) {
        const txid = row.txid?.trim().toLowerCase()
        if (!txid || trackedTxids.has(txid) || seenMissing.has(txid)) continue
        seenMissing.add(txid)
        missingLocks.push({
          txid,
          postTxid: row.post_txid?.trim() || txid,
          satsAmount: Number(row.sats_amount) || 0,
          unlockHeight: Number(row.unlock_height) || 0,
          status: 'unlockable',
        })
      }

      for (const row of activeLikes) {
        const txid = row.txid?.trim().toLowerCase()
        if (!txid || trackedTxids.has(txid) || seenMissing.has(txid)) continue
        seenMissing.add(txid)
        missingLocks.push({
          txid,
          postTxid: row.post_txid?.trim() || txid,
          satsAmount: Number(row.sats_amount) || 0,
          unlockHeight: Number(row.unlock_height) || 0,
          status: 'locked',
        })
      }

      const overlayActiveSats = activeLikes.reduce(
        (sum, row) => sum + (Number(row.sats_amount) || 0),
        0
      )
      const overlayUnlockableSats = unlockableLikes.reduce(
        (sum, row) => sum + (Number(row.sats_amount) || 0),
        0
      )

      setOverlayLocksScan({
        scannedAt: Date.now(),
        overlayActiveCount: activeLikes.length,
        overlayActiveSats,
        overlayUnlockableCount: unlockableLikes.length,
        overlayUnlockableSats,
        basketTotalCount: freshLocksBasket.outputs.length,
        missingLocks,
      })

      toast({
        description:
          missingLocks.length > 0
            ? `Found ${missingLocks.length} overlay ${missingLocks.length === 1 ? 'lock' : 'locks'} missing from vzn locks`
            : 'All active and unlockable overlay locks are in your vzn locks basket',
        duration: 3500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] overlay lock scan failed:', err)
      toast({
        variant: 'destructive',
        title: 'Overlay lock scan failed',
        description: message,
        duration: 4500,
      })
    } finally {
      setIsScanningOverlayLocks(false)
    }
  }

  const handleImportMissingLocks = async (
    locksToImport: MissingOverlayLock[],
    busyKey: string
  ) => {
    if (locksToImport.length === 0) return
    setImportLockBusyKey(busyKey)
    setImportLockProgress(
      locksToImport.length > 1 ? `Importing 1/${locksToImport.length}…` : 'Importing…'
    )
    const importedTxids = new Set<string>()
    const errors: string[] = []
    try {
      for (let i = 0; i < locksToImport.length; i += 1) {
        const item = locksToImport[i]
        if (locksToImport.length > 1) {
          setImportLockProgress(`Importing ${i + 1}/${locksToImport.length}…`)
        }
        try {
          await internalizeLockOnlyByTxid(item.txid, {
            likedTxid: item.postTxid,
          })
          importedTxids.add(item.txid)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          errors.push(`${item.txid.slice(0, 8)}…: ${message}`)
          console.warn('[brc100] import missing lock failed:', item.txid, err)
        }
      }

      if (importedTxids.size > 0) {
        setOverlayLocksScan((prev) =>
          prev
            ? {
                ...prev,
                basketTotalCount: prev.basketTotalCount + importedTxids.size,
                missingLocks: prev.missingLocks.filter(
                  (lock) => !importedTxids.has(lock.txid)
                ),
              }
            : prev
        )
        await Promise.all([
          loadBaskets(),
          fetchDetailedBalance(),
          queryClient.invalidateQueries({ queryKey: ['likes'] }),
        ])
      }

      if (importedTxids.size > 0 && errors.length === 0) {
        toast({
          title: `Imported ${importedTxids.size} ${importedTxids.size === 1 ? 'lock' : 'locks'}`,
          description: 'Added to your vzn locks basket.',
          duration: 3500,
        })
      } else if (importedTxids.size > 0 && errors.length > 0) {
        toast({
          title: `Imported ${importedTxids.size} of ${locksToImport.length} locks`,
          description: `${errors.length} failed: ${errors[0]}`,
          duration: 5500,
        })
      } else if (errors.length > 0) {
        toast({
          variant: 'destructive',
          title: 'Lock import failed',
          description: errors[0],
          duration: 5500,
        })
      }
    } finally {
      setImportLockBusyKey(null)
      setImportLockProgress(null)
    }
  }

  const handleScanGhostOutputs = async () => {
    setIsScanningGhosts(true)
    try {
      const result = await findUnbroadcastBasketOutputs()
      setGhostScanResult(result)
      toast({
        description:
          result.ghosts.length > 0
            ? `Found ${result.ghosts.length} unbroadcast ghost ${result.ghosts.length === 1 ? 'output' : 'outputs'} across ${result.checkedTxids} checked txids`
            : `All ${result.totalOutputs} outputs across ${result.checkedTxids} txids exist on-chain`,
        duration: 3500,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast({
        variant: 'destructive',
        title: 'Ghost scan failed',
        description: message,
        duration: 4000,
      })
    } finally {
      setIsScanningGhosts(false)
    }
  }

  const handleRelinquishGhostOutputs = async (
    entries: AppBasketOutputEntry[],
    busyKey: string
  ) => {
    if (entries.length === 0) return
    setRelinquishBusyKey(busyKey)
    try {
      const result = await relinquishBasketOutputs(
        entries.map((entry) => ({
          basket: entry.basket,
          outpoint: entry.outpoint,
        }))
      )
      const removedKeys = new Set(
        result.relinquished.map((item) => `${item.basket}:${item.outpoint}`)
      )
      setGhostScanResult((prev) =>
        prev
          ? {
              ...prev,
              ghosts: prev.ghosts.filter(
                (entry) => !removedKeys.has(`${entry.basket}:${entry.outpoint}`)
              ),
            }
          : prev
      )
      toast({
        variant: result.relinquished.length === 0 && result.errors.length > 0 ? 'destructive' : 'default',
        description:
          result.errors.length > 0
            ? `Relinquished ${result.relinquished.length} output(s) with ${result.errors.length} error(s): ${result.errors[0]}`
            : `Relinquished ${result.relinquished.length} ghost ${result.relinquished.length === 1 ? 'output' : 'outputs'}`,
        duration: 3500,
      })
      await Promise.all([loadBaskets(), fetchDetailedBalance()])
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast({
        variant: 'destructive',
        title: 'Relinquish failed',
        description: message,
        duration: 4000,
      })
    } finally {
      setRelinquishBusyKey(null)
    }
  }

  if (isRestoringBrc100) {
    return (
      <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-6">
        <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Restoring BRC-100 session…
        </div>
      </LiquidGlassCard>
    )
  }

  if (!isWalletInitialized) {
    return (
      <LiquidGlassCard className="w-full rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col items-center gap-5 py-4 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-400/15 text-amber-600 dark:border-amber-400/35 dark:text-amber-300">
            <Wallet className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <p className="font-nordwand text-lg font-bold tracking-tight">
              Connect a BRC-100 wallet
            </p>
            <p className="text-sm text-muted-foreground max-w-sm">
              View unlockable UTXOs, active locks, and funding outputs tracked in
              your wallet baskets.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2.5 w-full max-w-xs">
            <Button
              variant="outline"
              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active flex-1 rounded-full font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
              disabled={isConnectingBrc100}
              onClick={() => {
                void connectBrc100()
              }}
            >
              {isConnectingBrc100 ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                'Connect BRC-100'
              )}
            </Button>
            <Button
              asChild
              variant="outline"
              className="vzn-liquid-glass-btn flex-1 rounded-full font-sans font-semibold text-foreground hover:text-foreground"
            >
              <Link href="/basket">Open basket</Link>
            </Button>
          </div>
        </div>
      </LiquidGlassCard>
    )
  }

  const spendableFundingOutputs = baskets.funding?.spendableOutputs ?? []
  const fundingSats = baskets.funding?.spendableSatoshis ?? 0
  const mintReadyFundingOutputs = spendableFundingOutputs.filter((output) =>
    mintOutputSatoshis !== null
      ? (output.satoshis ?? 0) >= mintOutputSatoshis
      : !output.tags?.includes('change')
  )
  const changeFundingOutputs = spendableFundingOutputs.filter((output) =>
    mintOutputSatoshis !== null
      ? (output.satoshis ?? 0) < mintOutputSatoshis
      : Boolean(output.tags?.includes('change'))
  )
  const changeFundingSats = changeFundingOutputs.reduce(
    (sum, output) => sum + (output.satoshis ?? 0),
    0
  )
  const isAnyUnlocking = unlockingTarget !== null

  const handleSweepChangeToMainWallet = async () => {
    const parsedInputs = changeFundingOutputs
      .map((output) => {
        const parsed = parseOutpoint(output.outpoint)
        if (!parsed) return null
        return {
          txid: parsed.txid,
          vout: parsed.vout,
          satoshis: output.satoshis ?? 0,
          outpoint: output.outpoint,
        }
      })
      .filter(
        (item): item is { txid: string; vout: number; satoshis: number; outpoint: string } =>
          Boolean(item && item.satoshis > 0)
      )

    if (parsedInputs.length === 0) return

    setSweepChangeBusy('Preparing change sweep…')
    try {
      const result = await directSweepWocUtxosToMainWallet(
        parsedInputs,
        (status) => setSweepChangeBusy(status)
      )
      setPendingDirectSweeps(getPendingDirectSweepInternalizations())

      setSweepChangeBusy('Updating funding basket…')
      await relinquishStaleFundingOutputs(parsedInputs.map((i) => i.outpoint))

      await Promise.all([
        loadBaskets(),
        loadSweepActions({ silent: true }),
        fetchDetailedBalance(),
      ])

      toast({
        title: result.internalized
          ? 'Change swept to Main Wallet'
          : 'Change sweep broadcast — retry credit below',
        description: `${result.outputSatoshis.toLocaleString()} sats from ${parsedInputs.length} change UTXO${parsedInputs.length === 1 ? '' : 's'} (${formatShortTxid(result.txid, { headChars: 8, tailChars: 8 })}, fee ${result.feeSatoshis} sats).`,
        duration: 5000,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.warn('[brc100] sweep change failed:', err)
      toast({
        variant: 'destructive',
        title: 'Sweep change failed',
        description: message,
        duration: 5000,
      })
    } finally {
      setSweepChangeBusy(null)
    }
  }

  return (
    <div className="space-y-5">
      {/* Top Overview Card */}
      <LiquidGlassCard className="w-full rounded-3xl p-5 sm:p-6">
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-nordwand font-bold text-lg leading-none tracking-tight">
              Basket Details
            </p>
            {blockHeight > 0 ? (
              <span className="rounded-full border border-foreground/10 bg-white/45 px-2 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground dark:border-white/10 dark:bg-white/[0.06]">
                Block #{blockHeight.toLocaleString()}
              </span>
            ) : null}
          </div>

          {/* 3-stat quick summary */}
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('funding')}
              className={`rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${activeTab === 'funding'
                ? 'border-foreground/20 bg-white/70 dark:border-white/20 dark:bg-white/[0.09]'
                : 'border-foreground/[0.08] bg-white/45 hover:bg-white/60 dark:border-white/[0.08] dark:bg-white/[0.04]'
                }`}
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                Basket
              </p>
              <p
                className="mt-1 font-mono text-sm sm:text-base font-semibold tabular-nums text-foreground"
                title={`${fundingSats.toLocaleString()} sats`}
              >
                {isLoading && !baskets.funding
                  ? '…'
                  : formatSatsAbbreviated(fundingSats)}
              </p>
              <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {spendableFundingOutputs.length > 0 ? (
                  <>
                    {mintReadyFundingOutputs.length} mint-ready
                    {changeFundingOutputs.length > 0
                      ? ` · ${changeFundingOutputs.length} chg`
                      : ''}
                  </>
                ) : (
                  '0 UTXOs'
                )}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('locked')}
              className={`rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${activeTab === 'locked'
                ? 'border-amber-400/50 bg-gradient-to-b from-amber-400/[0.16] to-amber-400/[0.05]'
                : 'border-amber-400/25 bg-gradient-to-b from-amber-400/[0.08] to-amber-400/[0.02] hover:from-amber-400/[0.12]'
                }`}
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-amber-800/85 dark:text-amber-300/90">
                Still locked
              </p>
              <p
                className="mt-1 font-mono text-sm sm:text-base font-semibold tabular-nums text-amber-800 dark:text-amber-300"
                title={`${stillLockedSats.toLocaleString()} sats`}
              >
                {isLoading && !baskets.locks
                  ? '…'
                  : formatSatsAbbreviated(stillLockedSats)}
              </p>
              <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {stillLockedLocks.length} lock{stillLockedLocks.length === 1 ? '' : 's'}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('unlockable')}
              className={`rounded-2xl border px-3 py-2.5 text-left transition-all cursor-pointer ${activeTab === 'unlockable'
                ? 'border-emerald-500/40 bg-emerald-500/[0.12] dark:border-emerald-400/40 dark:bg-emerald-400/[0.10]'
                : 'border-emerald-500/20 bg-emerald-500/[0.05] hover:bg-emerald-500/[0.09] dark:border-emerald-400/20 dark:bg-emerald-400/[0.04]'
                }`}
            >
              <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-emerald-700/90 dark:text-emerald-300/90">
                Unlockable
              </p>
              <p
                className="mt-1 font-mono text-sm sm:text-base font-semibold tabular-nums text-emerald-800 dark:text-emerald-300"
                title={`${unlockableSats.toLocaleString()} sats`}
              >
                {isLoading && !baskets.locks
                  ? '…'
                  : formatSatsAbbreviated(unlockableSats)}
              </p>
              <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                {unlockableLocks.length} UTXO{unlockableLocks.length === 1 ? '' : 's'}
              </p>
            </button>
          </div>
        </div>
      </LiquidGlassCard>

      {error ? (
        <LiquidGlassCard
          interactive={false}
          className="w-full rounded-3xl p-4 border-destructive/30"
        >
          <p className="text-sm text-destructive">{error}</p>
        </LiquidGlassCard>
      ) : null}

      {/* Main Tabbed UTXOs Card */}
      <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
        <div className="space-y-4">
          {/* Segmented Tabs with sliding Liquid Glass pill */}
          <div className="relative grid grid-cols-3 rounded-full border border-foreground/[0.08] bg-foreground/[0.03] p-1 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
              style={{
                transform: `translateX(${activeTab === 'funding'
                  ? '0%'
                  : activeTab === 'locked'
                    ? '100%'
                    : '200%'
                  })`,
              }}
            >
              <div className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-full w-full rounded-full" />
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('funding')}
              className={`relative z-10 rounded-full px-3 py-2 text-xs font-sans font-semibold transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${activeTab === 'funding'
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-muted-foreground hover:text-foreground'
                }`}
            >
              Funding
              <span className="ml-1 font-mono text-[10px] opacity-80">
                ({mintReadyFundingOutputs.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('locked')}
              className={`relative z-10 rounded-full px-3 py-2 text-xs font-sans font-semibold transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${activeTab === 'locked'
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-muted-foreground hover:text-foreground'
                }`}
            >
              Locked
              <span className="ml-1 font-mono text-[10px] opacity-80">
                ({stillLockedLocks.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('unlockable')}
              className={`relative z-10 rounded-full px-3 py-2 text-xs font-sans font-semibold transition-colors duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${activeTab === 'unlockable'
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-muted-foreground hover:text-foreground'
                }`}
            >
              Unlockable
              <span className="ml-1 font-mono text-[10px] opacity-80">
                ({unlockableLocks.length})
              </span>
            </button>
          </div>

          {isLoading && !baskets.locks && !baskets.funding ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading wallet baskets…
            </div>
          ) : (
            <div key={activeTab} className="vzn-tab-panel-in">
              {activeTab === 'unlockable' ? (
                <div className="space-y-3">
                  {unlockableLocks.length > 0 ? (
                    <>
                      <div className="relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/[0.11] via-amber-400/[0.05] to-white/65 px-4 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85),0_1px_2px_rgba(120,82,18,0.06)] backdrop-blur-sm dark:border-amber-400/25 dark:from-amber-400/[0.12] dark:via-amber-400/[0.05] dark:to-white/[0.02] dark:shadow-[inset_0_1px_0_rgba(255,246,222,0.08)]">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="hidden sm:flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/[0.12] text-amber-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.65)] dark:border-amber-400/25 dark:bg-amber-400/[0.12] dark:text-amber-300 dark:shadow-none">
                            <LockOpen className="h-4 w-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-amber-900/80 dark:text-amber-300/90">
                                Ready to unlock
                              </span>
                              {unlockableLocks.length > 1 ? (
                                <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                  · {unlockableLocks.length} locks
                                </span>
                              ) : null}
                            </div>
                            <p className="font-mono text-base sm:text-lg font-bold tracking-tight tabular-nums text-foreground leading-snug">
                              {unlockableSats.toLocaleString()}{' '}
                              <span className="font-sans text-xs font-medium text-muted-foreground">
                                sats
                              </span>
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {unlockStep
                                ? unlockStep
                                : 'Unlocks straight into your Basket balance.'}
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isAnyUnlocking}
                          onClick={() =>
                            void handleUnlockItems(unlockableLocks, '__all__')
                          }
                          className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-10 rounded-full px-4 font-sans font-semibold text-amber-900 hover:text-amber-950 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:ring-2 focus-visible:ring-amber-400/45 focus-visible:ring-offset-0 shrink-0"
                        >
                          {unlockingTarget === '__all__' ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              {unlockStep || 'Unlocking…'}
                            </>
                          ) : (
                            <>
                              <LockOpen className="mr-2 h-4 w-4" />
                              Unlock all to Basket
                            </>
                          )}
                        </Button>
                      </div>

                      <div className="space-y-2.5">
                        {unlockableLocks.map((item) => (
                          <LockOutputRow
                            key={item.output.outpoint}
                            item={item}
                            onCopy={copy}
                            onUnlock={(target) =>
                              void handleUnlockItems([target], target.output.outpoint)
                            }
                            isUnlockingThis={unlockingTarget === item.output.outpoint}
                            isAnyUnlocking={isAnyUnlocking}
                          />
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-8 text-center">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-foreground/10 bg-white/50 text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]">
                        <LockOpen className="h-4 w-4" />
                      </div>
                      <p className="text-sm font-medium text-foreground">
                        Nothing ready to unlock yet
                      </p>
                      <p className="text-xs text-muted-foreground max-w-xs">
                        {stillLockedLocks.length > 0
                          ? `You have ${stillLockedLocks.length} active lock${stillLockedLocks.length === 1 ? '' : 's'} still maturing.`
                          : 'Completed lock-likes will appear here once their unlock block height is reached.'}
                      </p>
                    </div>
                  )}
                </div>
              ) : activeTab === 'locked' ? (
                <div className="space-y-2.5">
                  {stillLockedLocks.length > 0 ? (
                    <>
                      {(showAllLocked
                        ? stillLockedLocks
                        : stillLockedLocks.slice(0, 5)
                      ).map((item) => (
                        <LockOutputRow
                          key={item.output.outpoint}
                          item={item}
                          onCopy={copy}
                        />
                      ))}
                      {stillLockedLocks.length > 5 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setShowAllLocked((prev) => !prev)}
                          className="vzn-liquid-glass-btn w-full rounded-full text-xs font-sans font-semibold text-muted-foreground hover:text-foreground"
                        >
                          {showAllLocked
                            ? 'Show fewer'
                            : `Show all ${stillLockedLocks.length} locked UTXOs`}
                        </Button>
                      ) : null}
                    </>
                  ) : (
                    <div className="flex flex-col items-center gap-2 py-8 text-center">
                      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-foreground/10 bg-white/50 text-muted-foreground dark:border-white/10 dark:bg-white/[0.05]">
                        <Lock className="h-4 w-4" />
                      </div>
                      <p className="text-sm font-medium text-foreground">
                        No active locks
                      </p>
                      <p className="text-xs text-muted-foreground max-w-xs">
                        Lock sats on a post to see active lockups and their unlock
                        countdown here.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      {mintReadyFundingOutputs.length} mint-ready
                      {changeFundingOutputs.length > 0
                        ? ` · ${changeFundingOutputs.length} change`
                        : ''}
                    </p>
                    <p className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {fundingSats.toLocaleString()} sats
                    </p>
                  </div>

                  {changeFundingOutputs.length > 0 ? (
                    <div className="rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] p-3.5 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold text-foreground">
                            {changeFundingOutputs.length} leftover change UTXO
                            {changeFundingOutputs.length === 1 ? '' : 's'} (
                            {changeFundingSats.toLocaleString()} sats)
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {sweepChangeBusy
                              ? sweepChangeBusy
                              : 'Sweeps only small change to your main wallet — keeps mint-ready UTXOs untouched.'}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={Boolean(sweepChangeBusy) || Boolean(reconcileBusy)}
                          onClick={() => void handleSweepChangeToMainWallet()}
                          className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-8 rounded-full px-3.5 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 shrink-0"
                        >
                          {sweepChangeBusy ? (
                            <>
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                              Sweeping…
                            </>
                          ) : (
                            <>
                              <Send className="mr-1.5 h-3.5 w-3.5" />
                              Sweep change
                            </>
                          )}
                        </Button>
                      </div>

                      <details className="group">
                        <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/85 hover:text-foreground transition-colors">
                          <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                          Show change UTXOs ({changeFundingOutputs.length})
                        </summary>
                        <div className="mt-2 space-y-2">
                          {changeFundingOutputs.map((output) => (
                            <FundingOutputRow
                              key={output.outpoint}
                              output={output}
                              onCopy={copy}
                            />
                          ))}
                        </div>
                      </details>
                    </div>
                  ) : null}

                  {mintReadyFundingOutputs.length > 0 ? (
                    <div className="space-y-2.5">
                      {(showAllFunding
                        ? mintReadyFundingOutputs
                        : mintReadyFundingOutputs.slice(0, 5)
                      ).map((output) => (
                        <FundingOutputRow
                          key={output.outpoint}
                          output={output}
                          onCopy={copy}
                        />
                      ))}
                      {mintReadyFundingOutputs.length > 5 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setShowAllFunding((prev) => !prev)}
                          className="vzn-liquid-glass-btn w-full rounded-full text-xs font-sans font-semibold text-muted-foreground hover:text-foreground"
                        >
                          {showAllFunding
                            ? 'Show fewer'
                            : `Show all ${mintReadyFundingOutputs.length} mint-ready UTXOs`}
                        </Button>
                      ) : null}
                    </div>
                  ) : changeFundingOutputs.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No funding UTXOs yet. Prepare UTXOs from the Basket page or
                      unlock matured locks above.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          )}
        </div>
      </LiquidGlassCard>

      {/* Collapsible Advanced Tools */}
      <div className="space-y-4">
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowAdvancedTools((prev) => !prev)}
            className="vzn-liquid-glass-btn rounded-full px-4 text-xs font-sans font-semibold text-muted-foreground hover:text-foreground"
          >
            <span>Advanced Tools</span>
            <ChevronDown
              className={`ml-1.5 h-3.5 w-3.5 transition-transform duration-200 ${showAdvancedTools ? 'rotate-180' : ''
                }`}
            />
          </Button>
        </div>

        {showAdvancedTools ? (
          <div className="space-y-5">
            {/* Pending & Failed Sweep Actions Card */}
            <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
              {(() => {
                const allSweeps = sweepActions ?? []
                const pendingSweeps = allSweeps.filter((a) => a.isPendingOrFailed)
                const completedSweeps = allSweeps.filter((a) => !a.isPendingOrFailed)
                const abortablePending = pendingSweeps.filter((a) => Boolean(a.reference))

                return (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-nordwand text-base font-bold tracking-tight">
                            Pending &amp; failed sweeps
                          </p>
                          {pendingSweeps.length > 0 ? (
                            <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                              {pendingSweeps.length} stuck
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          Inspect `vzn` sweep actions stuck in broadcasting/failed
                          state so you can abort them (releasing locked inputs) or push
                          a valid signed tx straight to ARC.
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {abortablePending.length > 1 ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(sweepActionBusyKey) || isLoadingSweeps}
                            onClick={() => void handleAbortAllPendingSweeps()}
                            className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-9 rounded-full px-3.5 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                          >
                            {sweepActionBusyKey === '__abort_all__' ? (
                              <>
                                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                Aborting…
                              </>
                            ) : (
                              <>
                                <Ban className="mr-1.5 h-3.5 w-3.5" />
                                Abort all ({abortablePending.length})
                              </>
                            )}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isLoadingSweeps || Boolean(sweepActionBusyKey)}
                          onClick={() => void loadSweepActions()}
                          className="vzn-liquid-glass-btn h-9 rounded-full px-3.5 text-xs font-sans font-semibold text-foreground hover:text-foreground"
                        >
                          {isLoadingSweeps ? (
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                          )}
                          {sweepActions === null ? 'Check sweeps' : 'Refresh'}
                        </Button>
                      </div>
                    </div>

                    {isLoadingSweeps && sweepActions === null ? (
                      <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Loading wallet sweep actions…
                      </div>
                    ) : pendingSweeps.length > 0 ? (
                      <div className="space-y-2.5">
                        {pendingSweeps.map((action) => {
                          const isFailed = action.status === 'failed'
                          const isAborting = sweepActionBusyKey === `abort:${action.txid}`
                          const isPushing = sweepActionBusyKey === `push:${action.txid}`
                          return (
                            <div
                              key={action.txid || `${action.status}-${action.inputCount}`}
                              className="rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] p-3.5 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2.5">
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] ${isFailed
                                        ? 'border-destructive/40 bg-destructive/10 text-destructive'
                                        : 'border-amber-500/35 bg-amber-400/15 text-amber-800 dark:text-amber-300'
                                        }`}
                                    >
                                      <AlertTriangle className="h-2.5 w-2.5" />
                                      {action.status}
                                    </span>
                                    <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                                      {Math.abs(action.satoshis).toLocaleString()} sats
                                    </span>
                                    <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                      {action.inputCount} in → {action.outputCount} out
                                    </span>
                                  </div>

                                  {action.txid ? (
                                    <div className="flex items-center gap-1.5">
                                      <a
                                        href={wocTxUrl(action.txid)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="font-mono text-xs text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                                      >
                                        {formatShortTxid(action.txid, {
                                          headChars: 10,
                                          tailChars: 10,
                                        })}
                                      </a>
                                      <button
                                        type="button"
                                        onClick={() => copy(action.txid, 'Sweep txid')}
                                        className="text-muted-foreground/70 hover:text-foreground transition-colors cursor-pointer"
                                        title="Copy txid"
                                      >
                                        <Copy className="h-3 w-3" />
                                      </button>
                                    </div>
                                  ) : null}

                                  {action.reference ? (
                                    <p className="font-mono text-[10px] text-muted-foreground/85 break-all">
                                      ref: {action.reference}
                                    </p>
                                  ) : (
                                    <p className="text-[11px] text-muted-foreground">
                                      Wallet did not expose an abort reference for this
                                      action.
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                  {action.reference ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled={Boolean(sweepActionBusyKey)}
                                      onClick={() =>
                                        void handleAbortSweepAction(
                                          action.reference!,
                                          `abort:${action.txid}`
                                        )
                                      }
                                      className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-8 rounded-full px-3 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                                    >
                                      {isAborting ? (
                                        <>
                                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                          Aborting…
                                        </>
                                      ) : (
                                        <>
                                          <Ban className="mr-1.5 h-3.5 w-3.5" />
                                          Abort
                                        </>
                                      )}
                                    </Button>
                                  ) : null}

                                  {action.reconstructedRawTx ? (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled={Boolean(sweepActionBusyKey)}
                                      onClick={() => void handlePushSweepToArc(action)}
                                      className="vzn-liquid-glass-btn h-8 rounded-full px-3 text-xs font-sans font-semibold text-foreground hover:text-foreground"
                                      title="Broadcast this signed sweep transaction directly via Bitails / WhatsOnChain"
                                    >
                                      {isPushing ? (
                                        <>
                                          <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                                          Pushing…
                                        </>
                                      ) : (
                                        <>
                                          <Send className="mr-1.5 h-3.5 w-3.5" />
                                          Push to Network
                                        </>
                                      )}
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    ) : sweepActions !== null ? (
                      <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.07] px-4 py-3 text-xs text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/[0.06] dark:text-emerald-300">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>No pending or failed VZN sweep actions.</span>
                      </div>
                    ) : null}

                    {/* Manual abort fallback if wallet didn't emit a BRC-153 reference label */}
                    <details className="group">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/85 hover:text-foreground transition-colors">
                        <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                        Abort by reference manually
                      </summary>
                      <div className="mt-2.5 flex flex-col sm:flex-row gap-2">
                        <Input
                          value={manualAbortRef}
                          onChange={(e) => setManualAbortRef(e.target.value)}
                          placeholder="Paste base64 action reference from BSV Desktop"
                          spellCheck={false}
                          autoCapitalize="off"
                          autoCorrect="off"
                          disabled={Boolean(sweepActionBusyKey)}
                          className="vzn-liquid-glass-input h-10 flex-1 rounded-2xl px-3.5 font-mono text-xs text-foreground focus-visible:ring-2 focus-visible:ring-amber-400/30 focus-visible:ring-offset-0"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          disabled={!manualAbortRef.trim() || Boolean(sweepActionBusyKey)}
                          onClick={() => void handleManualAbortSubmit()}
                          className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-10 rounded-full px-4 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 shrink-0"
                        >
                          {sweepActionBusyKey === '__manual_abort__' ? (
                            <>
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                              Aborting…
                            </>
                          ) : (
                            'Abort action'
                          )}
                        </Button>
                      </div>
                    </details>

                    {completedSweeps.length > 0 ? (
                      <details className="group">
                        <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground/85 hover:text-foreground transition-colors">
                          <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                          Completed sweeps ({completedSweeps.length})
                        </summary>
                        <div className="mt-2 space-y-1.5">
                          {completedSweeps.slice(0, 10).map((action) => (
                            <div
                              key={action.txid}
                              className="flex items-center justify-between gap-2 rounded-xl border border-foreground/[0.07] bg-white/45 px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
                            >
                              <a
                                href={wocTxUrl(action.txid)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                              >
                                {formatShortTxid(action.txid, {
                                  headChars: 8,
                                  tailChars: 8,
                                })}
                              </a>
                              <span className="font-mono text-muted-foreground tabular-nums">
                                {Math.abs(action.satoshis).toLocaleString()} sats
                              </span>
                            </div>
                          ))}
                        </div>
                      </details>
                    ) : null}
                  </div>
                )
              })()}
            </LiquidGlassCard>

            {/* Reconcile & Clean Up (WhatsOnChain) Card */}
            <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="font-nordwand text-base font-bold tracking-tight">
                      Reconcile on-chain UTXOs
                    </p>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Check WhatsOnChain for any UTXOs at your funding address missing
                      from your basket, internalize them, or sweep everything cleanly to
                      your main wallet.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isScanningWoc || Boolean(reconcileBusy) || !walletAddress}
                    onClick={() => void handleScanWoc()}
                    className="vzn-liquid-glass-btn h-9 rounded-full px-4 text-xs font-sans font-semibold text-foreground hover:text-foreground shrink-0"
                  >
                    {isScanningWoc ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Scanning…
                      </>
                    ) : (
                      <>
                        <Search className="mr-1.5 h-3.5 w-3.5" />
                        {reconcileScan ? 'Rescan WOC' : 'Scan on-chain'}
                      </>
                    )}
                  </Button>
                </div>

                {pendingDirectSweeps.length > 0 ? (
                  <div className="space-y-2">
                    {pendingDirectSweeps.map((record) => (
                      <div
                        key={record.txid}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-amber-400/35 bg-amber-400/10 px-3.5 py-3"
                      >
                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold text-foreground">
                            Direct sweep on-chain ({record.satoshis.toLocaleString()} sats)
                          </p>
                          <a
                            href={wocTxUrl(record.txid)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-[11px] text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                          >
                            {formatShortTxid(record.txid, { headChars: 10, tailChars: 10 })}
                          </a>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={Boolean(reconcileBusy)}
                          onClick={() => void handleRetryPendingDirectSweep(record)}
                          className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-8 rounded-full px-3 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 shrink-0"
                        >
                          Retry credit to wallet
                        </Button>
                      </div>
                    ))}
                  </div>
                ) : null}

                {reconcileScan ? (
                  reconcileScan.untrackedOnChain.length === 0 &&
                    reconcileScan.staleInBasket.length === 0 ? (
                    <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.07] px-4 py-3 text-xs text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/[0.06] dark:text-emerald-300">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>
                        In sync — all {reconcileScan.wocTotalSats.toLocaleString()} sats
                        on-chain match your funding basket.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {reconcileScan.untrackedOnChain.length > 0 ? (
                        <div className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-semibold text-foreground">
                              {reconcileScan.untrackedOnChain.length} untracked on-chain
                              UTXO
                              {reconcileScan.untrackedOnChain.length === 1 ? '' : 's'}
                            </p>
                            <p className="font-mono text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                              {reconcileScan.untrackedOnChain
                                .reduce((sum, u) => sum + u.satoshis, 0)
                                .toLocaleString()}{' '}
                              sats
                            </p>
                          </div>

                          <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                            {reconcileScan.untrackedOnChain.map((utxo) => (
                              <div
                                key={utxo.outpoint}
                                className="flex items-center justify-between gap-2 rounded-xl border border-foreground/[0.07] bg-white/45 px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
                              >
                                <a
                                  href={wocTxUrl(utxo.txid)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-mono text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                                >
                                  {formatShortTxid(utxo.txid, {
                                    headChars: 8,
                                    tailChars: 8,
                                  })}
                                  .{utxo.vout}
                                </a>
                                <span className="font-mono font-semibold tabular-nums">
                                  {utxo.satoshis.toLocaleString()} sats
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="space-y-2 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={Boolean(reconcileBusy) || isScanningWoc}
                              onClick={() => void handleDirectSweepToMainWallet()}
                              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active w-full rounded-full py-2.5 font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                            >
                              {reconcileBusy ? (
                                <>
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                  {reconcileBusy}
                                </>
                              ) : (
                                <>
                                  <Send className="mr-2 h-4 w-4" />
                                  Direct Sweep to Main Wallet
                                </>
                              )}
                            </Button>
                            <div className="flex flex-col sm:flex-row gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                disabled={Boolean(reconcileBusy) || isScanningWoc}
                                onClick={() => void handleReconcileInternalize(false)}
                                className="vzn-liquid-glass-btn flex-1 rounded-full text-xs font-sans font-semibold text-foreground hover:text-foreground"
                              >
                                Internalize to Basket
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                disabled={Boolean(reconcileBusy) || isScanningWoc}
                                onClick={() => void handleReconcileInternalize(true)}
                                className="vzn-liquid-glass-btn flex-1 rounded-full text-xs font-sans font-semibold text-foreground hover:text-foreground"
                              >
                                Internalize &amp; Basket Sweep
                              </Button>
                            </div>
                          </div>
                        </div>
                      ) : null}

                      {reconcileScan.staleInBasket.length > 0 ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-foreground/[0.08] bg-white/45 px-3.5 py-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
                          <div className="space-y-0.5">
                            <p className="text-xs font-semibold text-foreground">
                              {reconcileScan.staleInBasket.length} stale basket output
                              {reconcileScan.staleInBasket.length === 1 ? '' : 's'}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Already spent on-chain — safe to drop from your local
                              funding basket.
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(reconcileBusy) || isScanningWoc}
                            onClick={() => void handleCleanStaleBasketOutputs()}
                            className="vzn-liquid-glass-btn h-8 rounded-full px-3 text-xs font-sans font-semibold text-foreground hover:text-foreground shrink-0"
                          >
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                            Clean stale
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  )
                ) : null}
              </div>
            </LiquidGlassCard>

            {/* Reconcile Overlay Locks Card */}
            <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-nordwand text-base font-bold tracking-tight">
                        Reconcile overlay locks
                      </p>
                      {overlayLocksScan && overlayLocksScan.missingLocks.length > 0 ? (
                        <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                          {overlayLocksScan.missingLocks.length} missing
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Compare active &amp; unlockable locks indexed on the overlay against
                      your <span className="font-mono">vzn locks</span> basket and import
                      any missing lock outputs.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      isScanningOverlayLocks ||
                      Boolean(importLockBusyKey) ||
                      blockHeight <= 0
                    }
                    onClick={() => void handleScanOverlayLocks()}
                    className="vzn-liquid-glass-btn h-9 rounded-full px-4 text-xs font-sans font-semibold text-foreground hover:text-foreground shrink-0"
                  >
                    {isScanningOverlayLocks ? (
                      <>
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                        Scanning…
                      </>
                    ) : (
                      <>
                        <Search className="mr-1.5 h-3.5 w-3.5" />
                        {overlayLocksScan ? 'Rescan overlay' : 'Scan overlay locks'}
                      </>
                    )}
                  </Button>
                </div>

                {overlayLocksScan ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                      <span>
                        Overlay active: {formatSatsAbbreviated(overlayLocksScan.overlayActiveSats)}{' '}
                        ({overlayLocksScan.overlayActiveCount})
                      </span>
                      <span>·</span>
                      <span>
                        Overlay unlockable:{' '}
                        {formatSatsAbbreviated(overlayLocksScan.overlayUnlockableSats)} (
                        {overlayLocksScan.overlayUnlockableCount})
                      </span>
                      <span>·</span>
                      <span>Basket locks: {overlayLocksScan.basketTotalCount}</span>
                    </div>

                    {overlayLocksScan.missingLocks.length === 0 ? (
                      <div className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.07] px-4 py-3 text-xs text-emerald-800 dark:border-emerald-400/25 dark:bg-emerald-400/[0.06] dark:text-emerald-300">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        <span>
                          In sync — all active and unlockable overlay locks are tracked in
                          your <span className="font-mono">vzn locks</span> basket.
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2.5 rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-foreground">
                            {overlayLocksScan.missingLocks.length} missing{' '}
                            {overlayLocksScan.missingLocks.length === 1 ? 'lock' : 'locks'}
                          </p>
                          <p className="font-mono text-xs font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                            {overlayLocksScan.missingLocks
                              .reduce((sum, item) => sum + item.satsAmount, 0)
                              .toLocaleString()}{' '}
                            sats
                          </p>
                        </div>

                        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                          {overlayLocksScan.missingLocks.map((lock) => {
                            const rowKey = `lock:${lock.txid}`
                            const isRowBusy =
                              importLockBusyKey === rowKey ||
                              importLockBusyKey === '__import_all_locks__'
                            return (
                              <div
                                key={lock.txid}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-foreground/[0.07] bg-white/45 px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.04]"
                              >
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <a
                                      href={wocTxUrl(lock.txid)}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-mono text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                                    >
                                      {formatShortTxid(lock.txid, {
                                        headChars: 8,
                                        tailChars: 8,
                                      })}
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => copy(lock.txid, 'Txid')}
                                      className="text-muted-foreground/70 hover:text-foreground transition-colors cursor-pointer"
                                      title="Copy txid"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </button>
                                    <span
                                      className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] ${
                                        lock.status === 'unlockable'
                                          ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                          : 'border-amber-400/35 bg-amber-400/10 text-amber-800 dark:text-amber-300'
                                      }`}
                                    >
                                      {lock.status === 'unlockable'
                                        ? 'Unlockable'
                                        : `Locked · #${lock.unlockHeight.toLocaleString()}`}
                                    </span>
                                  </div>
                                  <p className="font-mono text-[11px] font-semibold tabular-nums text-foreground">
                                    {lock.satsAmount.toLocaleString()} sats
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={Boolean(importLockBusyKey) || isScanningOverlayLocks}
                                  onClick={() =>
                                    void handleImportMissingLocks([lock], rowKey)
                                  }
                                  className="vzn-liquid-glass-btn h-7 rounded-full px-3 text-[11px] font-sans font-semibold text-foreground hover:text-foreground shrink-0"
                                >
                                  {isRowBusy ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    'Import'
                                  )}
                                </Button>
                              </div>
                            )
                          })}
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          disabled={
                            Boolean(importLockBusyKey) || isScanningOverlayLocks
                          }
                          onClick={() =>
                            void handleImportMissingLocks(
                              overlayLocksScan.missingLocks,
                              '__import_all_locks__'
                            )
                          }
                          className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active w-full rounded-full py-2.5 font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                        >
                          {importLockBusyKey === '__import_all_locks__' ? (
                            <>
                              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                              {importLockProgress || 'Importing…'}
                            </>
                          ) : (
                            <>
                              <Lock className="mr-2 h-4 w-4" />
                              Import all missing locks ({overlayLocksScan.missingLocks.length})
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </LiquidGlassCard>

            {/* Import Mint Card */}
            <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
              <div className="space-y-3.5">
                <div className="space-y-1">
                  <p className="font-nordwand text-base font-bold tracking-tight">
                    Import mint by txid
                  </p>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Retroactively basket-insert lock (+ change) from a LockLikeMint
                    you already broadcast.
                  </p>
                </div>
                <div className="space-y-2">
                  <Label
                    htmlFor="importMintTxid"
                    className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
                  >
                    Transaction id
                  </Label>
                  <Input
                    id="importMintTxid"
                    value={importTxid}
                    onChange={(e) => setImportTxid(e.target.value.trim())}
                    placeholder="64-char mint txid"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className="vzn-liquid-glass-input h-11 rounded-2xl px-3.5 font-mono text-xs sm:text-sm text-foreground focus-visible:ring-2 focus-visible:ring-amber-400/30 focus-visible:ring-offset-0"
                    disabled={isImporting}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleImportMint()}
                  disabled={isImporting || importTxid.length < 64}
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active w-full rounded-full py-2.5 font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:ring-2 focus-visible:ring-amber-400/45 focus-visible:ring-offset-0"
                >
                  {isImporting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Importing…
                    </>
                  ) : (
                    'Internalize mint'
                  )}
                </Button>
              </div>
            </LiquidGlassCard>

            {/* Relinquish Ghost / Unbroadcast Outputs Card */}
            <LiquidGlassCard interactive={false} className="w-full rounded-3xl p-5 sm:p-6">
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-nordwand text-base font-bold tracking-tight">
                        Relinquish ghost / unbroadcast outputs
                      </p>
                      {ghostScanResult && ghostScanResult.ghosts.length > 0 ? (
                        <span className="rounded-full border border-amber-400/40 bg-amber-400/15 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                          {ghostScanResult.ghosts.length} ghost
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Scan <span className="font-mono">vzn mint funding</span>,{' '}
                      <span className="font-mono">vzn locks</span>, and{' '}
                      <span className="font-mono">bsv21</span> for outputs whose txid
                      returns 404 on-chain, grouped by txid so you can relinquish them.
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {ghostScanResult && ghostScanResult.ghosts.length > 0 ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(relinquishBusyKey) || isScanningGhosts}
                        onClick={() =>
                          void handleRelinquishGhostOutputs(
                            ghostScanResult.ghosts,
                            '__relinquish_all__'
                          )
                        }
                        className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active h-9 rounded-full px-3.5 text-xs font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                      >
                        {relinquishBusyKey === '__relinquish_all__' ? (
                          <>
                            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            Relinquishing…
                          </>
                        ) : (
                          <>
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                            Relinquish all ({ghostScanResult.ghosts.length})
                          </>
                        )}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isScanningGhosts || Boolean(relinquishBusyKey)}
                      onClick={() => void handleScanGhostOutputs()}
                      className="vzn-liquid-glass-btn h-9 rounded-full px-3.5 text-xs font-sans font-semibold text-foreground hover:text-foreground"
                    >
                      {isScanningGhosts ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Search className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {ghostScanResult === null ? 'Scan 404 outputs' : 'Re-scan'}
                    </Button>
                  </div>
                </div>

                {ghostScanResult ? (
                  ghostScanResult.ghosts.length > 0 ? (
                    <div className="space-y-2.5">
                      {(() => {
                        const grouped = new Map<string, AppBasketOutputEntry[]>()
                        for (const entry of ghostScanResult.ghosts) {
                          const list = grouped.get(entry.txid)
                          if (list) list.push(entry)
                          else grouped.set(entry.txid, [entry])
                        }
                        return Array.from(grouped.entries()).map(([txid, entries]) => {
                          const sorted = [...entries].sort((a, b) => a.vout - b.vout)
                          const totalSats = sorted.reduce(
                            (sum, item) => sum + item.satoshis,
                            0
                          )
                          const groupKey = `tx:${txid}`
                          const isGroupBusy =
                            relinquishBusyKey === groupKey ||
                            relinquishBusyKey === '__relinquish_all__'
                          return (
                            <div
                              key={txid}
                              className="rounded-2xl border border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] p-3.5 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0 space-y-0.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono text-xs font-semibold text-foreground">
                                      {formatShortTxid(txid, {
                                        headChars: 10,
                                        tailChars: 10,
                                      })}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copy(txid, 'Txid')}
                                      className="text-muted-foreground/70 hover:text-foreground transition-colors cursor-pointer"
                                      title="Copy txid"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </button>
                                  </div>
                                  <p className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                    {sorted.length}{' '}
                                    {sorted.length === 1 ? 'output' : 'outputs'} ·{' '}
                                    {totalSats.toLocaleString()} sats total
                                  </p>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={Boolean(relinquishBusyKey)}
                                  onClick={() =>
                                    void handleRelinquishGhostOutputs(sorted, groupKey)
                                  }
                                  className="vzn-liquid-glass-btn h-8 rounded-full px-3 text-xs font-sans font-semibold text-foreground hover:text-foreground"
                                >
                                  {isGroupBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <Trash2 className="mr-1.5 h-3 w-3" />
                                      Relinquish tx ({sorted.length})
                                    </>
                                  )}
                                </Button>
                              </div>

                              <div className="flex flex-wrap gap-1.5">
                                {sorted.map((entry) => {
                                  const rowKey = `${entry.basket}:${entry.outpoint}`
                                  const isRowBusy =
                                    isGroupBusy || relinquishBusyKey === rowKey
                                  return (
                                    <button
                                      key={rowKey}
                                      type="button"
                                      disabled={Boolean(relinquishBusyKey)}
                                      onClick={() =>
                                        void handleRelinquishGhostOutputs(
                                          [entry],
                                          rowKey
                                        )
                                      }
                                      title={`Relinquish ${entry.outpoint} from ${entry.basket}`}
                                      className="inline-flex items-center gap-1.5 rounded-full border border-foreground/10 bg-foreground/[0.04] hover:border-amber-400/50 hover:bg-amber-400/10 px-2.5 py-1 font-mono text-[10px] text-foreground/85 transition-colors cursor-pointer disabled:opacity-50"
                                    >
                                      <span>{entry.basket}</span>
                                      <span className="text-muted-foreground">
                                        .{entry.vout}
                                      </span>
                                      <span className="tabular-nums text-foreground">
                                        {entry.satoshis.toLocaleString()}s
                                      </span>
                                      {isRowBusy ? (
                                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-2.5 w-2.5 text-muted-foreground" />
                                      )}
                                    </button>
                                  )
                                })}
                              </div>
                            </div>
                          )
                        })
                      })()}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        No unbroadcast 404 outputs found ({ghostScanResult.totalOutputs}{' '}
                        outputs checked across {ghostScanResult.checkedTxids} txids).
                      </span>
                    </div>
                  )
                ) : null}

                {ghostScanResult && ghostScanResult.errors.length > 0 ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Scan warnings: {ghostScanResult.errors.join(' · ')}
                  </p>
                ) : null}
              </div>
            </LiquidGlassCard>
          </div>
        ) : null}
      </div>
    </div>
  )
}
