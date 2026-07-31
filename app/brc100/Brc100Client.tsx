'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Copy, Loader2, RefreshCw, Wallet } from 'lucide-react'
import type { WalletOutput } from '@bsv/sdk'
import { Button } from '@/app/components/ui/button'
import { Card, CardContent } from '@/app/components/ui/card'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { useToast } from '@/app/hooks/use-toast'
import { useWallet } from '@/app/hooks/use-wallet'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import {
  listBrc100BasketOutputs,
  parseOutpoint,
  type Brc100BasketListing,
} from '@/app/lib/brc100/baskets'
import {
  BRC100_FUNDING_BASKET,
  BRC100_LOCKS_BASKET,
} from '@/app/lib/brc100/constants'
import { importMintByTxid } from '@/app/lib/brc100/internalize'
import { wocTxUrl } from '@/app/lib/explorer'
import { formatShortTxid } from '@/app/lib/utils'

type BasketState = {
  funding: Brc100BasketListing | null
  locks: Brc100BasketListing | null
}

type OutputKind = 'funding' | 'lock'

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

function lockSpendStatus(
  output: WalletOutput,
  unlockHeight: number | undefined,
  blockHeight: number | null | undefined
): { label: string; spendable: boolean } {
  if (
    typeof unlockHeight === 'number' &&
    typeof blockHeight === 'number' &&
    blockHeight > 0 &&
    blockHeight < unlockHeight
  ) {
    return { label: `locked → ${unlockHeight}`, spendable: false }
  }
  if (
    typeof unlockHeight === 'number' &&
    (typeof blockHeight !== 'number' || blockHeight <= 0)
  ) {
    // Don't claim spendable while height is unknown.
    return { label: `unlocks @ ${unlockHeight}`, spendable: false }
  }
  return {
    label: output.spendable ? 'spendable' : 'unspendable',
    spendable: Boolean(output.spendable),
  }
}

function OutputCard({
  output,
  kind,
  blockHeight,
  onCopy,
}: {
  output: WalletOutput
  kind: OutputKind
  blockHeight?: number | null
  onCopy: (text: string, label: string) => void
}) {
  const parsed = parseOutpoint(output.outpoint)
  let instructions: unknown = null
  if (output.customInstructions) {
    try {
      instructions = JSON.parse(output.customInstructions)
    } catch {
      instructions = output.customInstructions
    }
  }

  const unlockHeight =
    kind === 'lock' ? parseUnlockHeight(instructions, output.tags) : undefined
  const status =
    kind === 'lock'
      ? lockSpendStatus(output, unlockHeight, blockHeight)
      : {
          label: output.spendable ? 'spendable' : 'unspendable',
          spendable: Boolean(output.spendable),
        }

  return (
    <div className="rounded-xl border border-border/60 bg-background/70 p-3 space-y-2 backdrop-blur">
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
              className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] ${
                status.spendable
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'bg-muted text-muted-foreground'
              }`}
            >
              {status.label}
            </span>
          </div>
          {parsed ? (
            <a
              href={wocTxUrl(parsed.txid)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-xs text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors break-all"
            >
              {formatShortTxid(parsed.txid, {
                headChars: 10,
                tailChars: 10,
              })}
              .{parsed.vout}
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
          className="h-7 w-7 shrink-0 rounded-full"
          title="Copy outpoint"
          onClick={() => onCopy(output.outpoint, 'Outpoint')}
        >
          <Copy className="h-3.5 w-3.5" />
        </Button>
      </div>

      {instructions ? (
        <pre className="overflow-x-auto rounded-lg border border-border/50 bg-muted/30 p-2 font-mono text-[10px] leading-relaxed text-muted-foreground">
          {typeof instructions === 'string'
            ? instructions
            : JSON.stringify(instructions, null, 2)}
        </pre>
      ) : null}

      {(output.tags?.length || output.labels?.length) ? (
        <div className="flex flex-wrap gap-1.5">
          {output.tags?.map((tag) => (
            <span
              key={`tag-${tag}`}
              className="rounded-full border border-border/60 px-2 py-0.5 font-mono text-[10px] text-muted-foreground"
            >
              #{tag}
            </span>
          ))}
          {output.labels?.map((label) => (
            <span
              key={`label-${label}`}
              className="rounded-full border border-amber-400/30 bg-amber-400/5 px-2 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-300"
            >
              {label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function BasketSection({
  title,
  basketName,
  description,
  listing,
  isLoading,
  emptyHint,
  kind,
  blockHeight,
  onCopy,
}: {
  title: string
  basketName: string
  description: string
  listing: Brc100BasketListing | null
  isLoading: boolean
  emptyHint: string
  kind: OutputKind
  blockHeight?: number | null
  onCopy: (text: string, label: string) => void
}) {
  return (
    <Card className="w-full rounded-2xl border-border/60 bg-background/60 backdrop-blur shadow-none">
      <CardContent className="space-y-3 pt-5">
        <div className="space-y-1">
          <p className="font-medium tracking-tight">{title}</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            Basket · {basketName}
          </p>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {description}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-border/60 bg-background/70 px-3 py-2.5 backdrop-blur">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Outputs
            </p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums">
              {isLoading && !listing ? '…' : (listing?.totalOutputs ?? 0)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-400/30 bg-gradient-to-b from-amber-400/[0.10] to-amber-400/[0.02] px-3 py-2.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              Basket sats
            </p>
            <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
              {isLoading && !listing
                ? '…'
                : (listing?.satoshis ?? 0).toLocaleString()}
              <span className="ml-1 text-[11px] font-sans font-medium text-muted-foreground">
                sats
              </span>
            </p>
          </div>
        </div>

        {isLoading && !listing ? (
          <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : null}

        {!isLoading && listing && listing.outputs.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {emptyHint}
          </p>
        ) : null}

        <div className="space-y-2">
          {listing?.outputs.map((output) => (
            <OutputCard
              key={output.outpoint}
              output={output}
              kind={kind}
              blockHeight={blockHeight}
              onCopy={onCopy}
            />
          ))}
        </div>
      </CardContent>
    </Card>
  )
}

export default function Brc100Client() {
  const { toast } = useToast()
  const { blockHeight } = useBlockHeightContext()
  const {
    isWalletInitialized,
    walletMode,
    isConnectingBrc100,
    isRestoringBrc100,
    connectBrc100,
  } = useWallet()

  const [baskets, setBaskets] = useState<BasketState>({
    funding: null,
    locks: null,
  })
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [importTxid, setImportTxid] = useState('')
  const [isImporting, setIsImporting] = useState(false)

  const isBrc100 =
    walletMode === 'brc100' ||
    (typeof window !== 'undefined' &&
      window.sessionStorage.getItem('walletMode') === 'brc100')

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

  useEffect(() => {
    if (isWalletInitialized && isBrc100) {
      void loadBaskets()
    }
  }, [isWalletInitialized, isBrc100, loadBaskets])

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      toast({ description: `${label} copied`, duration: 1500 })
    })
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
        description: `Imported lock vout ${result.lockOutputIndex}${
          typeof result.changeOutputIndex === 'number'
            ? ` + change vout ${result.changeOutputIndex}`
            : ''
        } (${result.lockAmount.toLocaleString()} sats)`,
        duration: 3500,
      })
      setImportTxid('')
      await loadBaskets()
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

  if (isRestoringBrc100) {
    return (
      <Card className="w-full rounded-2xl border-border/60 bg-background/60 backdrop-blur shadow-none">
        <CardContent className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Restoring BRC-100 session…
        </CardContent>
      </Card>
    )
  }

  if (!isWalletInitialized || !isBrc100) {
    return (
      <Card className="w-full rounded-2xl border-border/60 bg-background/60 backdrop-blur shadow-none">
        <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Wallet className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <p className="font-medium">Connect a BRC-100 wallet</p>
            <p className="text-sm text-muted-foreground max-w-sm">
              This page lists VZN.gold funding and lock outputs tracked in your
              wallet baskets.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2 w-full max-w-xs">
            <Button
              className="flex-1"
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
            <Button asChild variant="outline" className="flex-1">
              <Link href="/basket">Open basket</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card className="w-full rounded-2xl border-amber-400/35 bg-gradient-to-b from-amber-400/[0.10] via-amber-400/[0.03] to-transparent shadow-none">
        <CardContent className="flex items-start justify-between gap-3 pt-5">
          <div className="min-w-0 space-y-1">
            <p className="font-vzn-headings text-lg leading-none tracking-tight">
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#FBBF24] via-[#F59E0B] to-[#FBBF24]">
                VZN.gold
              </span>
            </p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Baskets owned by this app. Prepare UTXOs fill funding; successful
              mints insert lockups and change.
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 rounded-full hover:bg-amber-400/10 hover:text-amber-600 dark:hover:text-amber-300"
            onClick={() => void loadBaskets()}
            disabled={isLoading}
            title="Refresh baskets"
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
          </Button>
        </CardContent>
      </Card>

      {error ? (
        <Card className="w-full rounded-2xl border-destructive/40 bg-destructive/5 shadow-none">
          <CardContent className="py-4 text-sm text-destructive">{error}</CardContent>
        </Card>
      ) : null}

      <Card className="w-full rounded-2xl border-border/60 bg-background/60 backdrop-blur shadow-none">
        <CardContent className="space-y-3 pt-5">
          <div className="space-y-1">
            <p className="font-medium tracking-tight">Import mint by txid</p>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Retroactively basket-insert lock (+ change) from a LockLikeMint
              you already broadcast. Uses your payment address to find outputs.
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
              className="h-11 rounded-xl border-border/70 bg-background/70 font-mono text-xs sm:text-sm backdrop-blur focus-visible:border-amber-400/60 focus-visible:ring-amber-400/30"
              disabled={isImporting}
            />
          </div>
          <Button
            type="button"
            onClick={() => void handleImportMint()}
            disabled={isImporting || importTxid.length < 64}
            className="w-full rounded-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 text-black hover:opacity-95"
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
        </CardContent>
      </Card>

      <BasketSection
        title="Mint funding"
        basketName={BRC100_FUNDING_BASKET}
        description="Prepared UTXOs and mint change held in this funding basket."
        listing={baskets.funding}
        isLoading={isLoading}
        emptyHint="No funding outputs yet. Prepare UTXOs from the wallet page."
        kind="funding"
        onCopy={copy}
      />

      <BasketSection
        title="Locks"
        basketName={BRC100_LOCKS_BASKET}
        description="Lockup outputs from successful LockLikeMints — marked spendable only after the unlock height."
        listing={baskets.locks}
        isLoading={isLoading}
        emptyHint="No locks tracked yet. Complete a lock-like mint to fill this basket."
        kind="lock"
        blockHeight={blockHeight}
        onCopy={copy}
      />
    </div>
  )
}
