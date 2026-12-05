'use client'

import { AlertTriangle, CheckCircle2, GitFork, Loader2 } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { bananaBlocksTxUrl } from '@/app/lib/explorer'
import type { CatchupLogEvent, MinterCatchupResult } from '@/app/lib/overlay/minter-catchup'
import { cn, formatShortTxid } from '@/app/lib/utils'

const SECRET_STORAGE_KEY = 'vzn.catchup.secret'

type StreamLine = CatchupLogEvent | ({ phase: 'result' } & MinterCatchupResult)

function isResult(line: StreamLine): line is { phase: 'result' } & MinterCatchupResult {
  return line.phase === 'result'
}

function formatTime(at: string): string {
  return new Date(at).toLocaleTimeString([], { hour12: false })
}

export default function CatchupClient() {
  const [secret, setSecret] = useState('')
  const [running, setRunning] = useState<'dry' | 'live' | null>(null)
  const [events, setEvents] = useState<CatchupLogEvent[]>([])
  const [result, setResult] = useState<MinterCatchupResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    setSecret(sessionStorage.getItem(SECRET_STORAGE_KEY) ?? '')
  }, [])

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [events])

  async function run(mode: 'dry' | 'live') {
    sessionStorage.setItem(SECRET_STORAGE_KEY, secret.trim())
    setRunning(mode)
    setEvents([])
    setResult(null)
    setError(null)
    const controller = new AbortController()
    abortRef.current = controller

    try {
      const params = new URLSearchParams({ dryRun: mode === 'dry' ? '1' : '0' })
      const response = await fetch(`/api/overlay/minters/catchup?${params}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret.trim()}` },
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        const body = await response.text()
        throw new Error(`${response.status}: ${body.slice(0, 300)}`)
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const raw of lines) {
          if (!raw.trim()) continue
          const line = JSON.parse(raw) as StreamLine
          if (isResult(line)) setResult(line)
          else setEvents((previous) => [...previous, line])
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      abortRef.current = null
      setRunning(null)
    }
  }

  return (
    <div className="space-y-5">
      <LiquidGlassCard interactive={false} className="rounded-3xl p-5 sm:p-6 space-y-5">
        <p className="text-sm text-muted-foreground leading-relaxed">
          Verifies every spent minter output in overlay history against WhatsOnChain to
          evict unmined/conflicted ghost transactions and reconnect canonical branches,
          walks the live minter frontier forward to submit any missing on-chain spends,
          then audits supply balance and partly indexed mints. Dry run only reports.
        </p>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label
              htmlFor="catchup-secret"
              className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
            >
              Backfill secret
            </Label>
            <Input
              id="catchup-secret"
              type="password"
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              autoComplete="off"
              disabled={running !== null}
              placeholder="Enter BACKFILL_SECRET"
              className="vzn-liquid-glass-input h-11 rounded-2xl px-3.5 text-foreground focus-visible:ring-2 focus-visible:ring-amber-400/30 focus-visible:ring-offset-0"
            />
          </div>

          <div className="flex flex-wrap gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={() => run('dry')}
              disabled={!secret.trim() || running !== null}
              className="vzn-liquid-glass-btn rounded-full px-5 font-sans font-semibold text-foreground hover:text-foreground"
            >
              {running === 'dry' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Dry run
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => run('live')}
              disabled={!secret.trim() || running !== null}
              className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active rounded-full px-5 font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
            >
              {running === 'live' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Run catch-up &amp; repair
            </Button>
            {running !== null && (
              <Button
                type="button"
                variant="outline"
                onClick={() => abortRef.current?.abort()}
                className="vzn-liquid-glass-btn rounded-full px-4 font-sans font-semibold text-muted-foreground hover:text-foreground"
              >
                Stop watching
              </Button>
            )}
          </div>
        </div>
      </LiquidGlassCard>

      {error && (
        <LiquidGlassCard interactive={false} className="rounded-3xl p-4">
          <p className="text-sm text-destructive">{error}</p>
        </LiquidGlassCard>
      )}

      {result && (
        <LiquidGlassCard interactive={false} className="rounded-3xl p-5 sm:p-6 space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">
              {result.dryRun ? 'Dry run' : 'Catch-up'} stopped:{' '}
              <span className="font-mono text-amber-700 dark:text-amber-300">
                {result.stoppedBecause}
              </span>
            </p>
            <span className="font-mono text-xs text-muted-foreground">
              {result.rounds} round(s) · {result.submitted} submitted · {result.failed} failed
            </span>
          </div>

          {result.lineage && (
            <div className="vzn-liquid-glass-inset rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Lineage verification ({result.lineage.checkedSpentOutputs} spent checked)
                </span>
                {result.lineage.conflicts.length === 0 ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Clean
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {result.lineage.conflicts.length} conflict
                    {result.lineage.conflicts.length === 1 ? '' : 's'}
                    {result.lineage.applied ? ' (repaired)' : ' (dry run)'}
                  </span>
                )}
              </div>

              {result.lineage.conflicts.length > 0 && (
                <div className="space-y-1.5">
                  {result.lineage.conflicts.map((conflict, idx) => (
                    <div
                      key={`${conflict.parentOutpoint ?? conflict.overlaySpendTxid}-${idx}`}
                      className="rounded-xl border border-foreground/10 dark:border-white/10 bg-white/40 dark:bg-black/25 px-3 py-2 text-xs font-mono space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-amber-700 dark:text-amber-300 uppercase text-[10px] tracking-[0.1em]">
                          {conflict.kind} · {conflict.action}
                        </span>
                        {conflict.parentOutpoint && (
                          <span className="text-muted-foreground">
                            parent {formatShortTxid(conflict.parentOutpoint, { headChars: 6, tailChars: 6 })}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                        <span className="text-destructive">
                          evict {formatShortTxid(conflict.overlaySpendTxid)}
                        </span>
                        {conflict.chainSpendTxid && (
                          <a
                            href={bananaBlocksTxUrl(conflict.chainSpendTxid)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-emerald-700 dark:text-emerald-400 underline-offset-2 hover:underline"
                          >
                            chain → {formatShortTxid(conflict.chainSpendTxid)}
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {result.lineage.repairResponse && (
                <p className="text-xs font-mono text-muted-foreground">
                  Applied: evicted {result.lineage.repairResponse.evictedOutputs} output(s),{' '}
                  {result.lineage.repairResponse.evictedTokenOutputs} token row(s),{' '}
                  {result.lineage.repairResponse.evictedLockLikes} lock-like(s); updated{' '}
                  {result.lineage.repairResponse.updatedSpends} parent spend(s)
                </p>
              )}

              {result.lineage.orphanedOnChainTxids.length > 0 && (
                <div className="space-y-1">
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Disconnected on-chain tx(s) still missing an ancestor:
                  </p>
                  {result.lineage.orphanedOnChainTxids.map((txid) => (
                    <a
                      key={txid}
                      href={bananaBlocksTxUrl(txid)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-xs font-mono text-muted-foreground underline-offset-2 hover:underline"
                    >
                      {formatShortTxid(txid)}
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {result.audit && (
            <div className="vzn-liquid-glass-inset rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Tree &amp; supply audit
                </span>
                <div className="flex items-center gap-3">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em]',
                      result.audit.supplyBalanced
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300'
                    )}
                  >
                    {result.audit.supplyBalanced ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Balanced
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Needs attention
                      </>
                    )}
                  </span>
                  <Link
                    href="/tree"
                    className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-amber-700 hover:underline dark:text-amber-300"
                  >
                    <GitFork className="h-3 w-3" />
                    View tree
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-foreground/10 dark:border-white/10 bg-white/40 dark:bg-black/25 px-3 py-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Canonical Mints
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-foreground">
                    {result.audit.mintCount.toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {result.audit.liveOutputCount} live minters (expect {result.audit.mintCount + 1})
                  </div>
                </div>

                <div className="rounded-xl border border-foreground/10 dark:border-white/10 bg-white/40 dark:bg-black/25 px-3 py-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Minted User Rewards
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-300">
                    {Number(result.audit.mintRewardTokens).toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {result.audit.mintRewardOutputs} reward output
                    {result.audit.mintRewardOutputs === 1 ? '' : 's'} (vout 4)
                  </div>
                </div>

                <div className="rounded-xl border border-foreground/10 dark:border-white/10 bg-white/40 dark:bg-black/25 px-3 py-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    In Minter Contracts
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-foreground">
                    {Number(result.audit.liveMinterTokens).toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    remaining across vout 0 &amp; 1
                  </div>
                </div>

                <div className="rounded-xl border border-foreground/10 dark:border-white/10 bg-white/40 dark:bg-black/25 px-3 py-2.5">
                  <div className="font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
                    Circulating Wallets
                  </div>
                  <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {Number(result.audit.circulatingTokens).toLocaleString()}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    {result.audit.circulatingOutputs} unspent UTXO
                    {result.audit.circulatingOutputs === 1 ? '' : 's'}
                    {result.audit.secondaryTransferTxCount > 0
                      ? ` · ${result.audit.secondaryTransferTxCount} transfer tx`
                      : ''}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-foreground/10 dark:border-white/10 pt-2.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                <span>
                  {Number(result.audit.liveMinterTokens).toLocaleString()} (contracts) +{' '}
                  {Number(result.audit.mintRewardTokens).toLocaleString()} (minted) ={' '}
                  <strong className="text-foreground">
                    {(
                      BigInt(result.audit.liveMinterTokens) + BigInt(result.audit.mintRewardTokens)
                    ).toLocaleString()}
                  </strong>
                </span>
                <span>
                  cap {Number(result.audit.totalSupply).toLocaleString()}
                </span>
              </div>

              {result.repaired ? (
                <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                  {result.repaired} partly indexed mint(s) resubmitted
                </p>
              ) : null}

              {result.audit.disconnectedMinterTxids.length > 0 && (
                <div className="space-y-1 pt-1">
                  <p className="text-xs font-mono text-amber-700 dark:text-amber-300">
                    {result.audit.disconnectedMinterTxids.length} disconnected minter tx(s) in overlay history:
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {result.audit.disconnectedMinterTxids.map((txid) => (
                      <a
                        key={txid}
                        href={bananaBlocksTxUrl(txid)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-mono text-muted-foreground underline-offset-2 hover:underline"
                      >
                        {formatShortTxid(txid)}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {result.audit.incomplete.length > 0 && (
                <div className="space-y-1 pt-1">
                  {result.audit.incomplete.map((mint) => (
                    <p key={mint.txid} className="text-xs font-mono break-all">
                      <a
                        href={bananaBlocksTxUrl(mint.txid)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline-offset-2 hover:underline"
                      >
                        {formatShortTxid(mint.txid)}
                      </a>{' '}
                      <span className="text-destructive">
                        still partly indexed: {mint.minterChildren} minter output(s),{' '}
                        {mint.rewardOutputs} reward(s)
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {result.failures.length > 0 && (
            <div className="space-y-1">
              {result.failures.map((failure) => (
                <p key={`${failure.parent}-${failure.txid}`} className="text-xs font-mono break-all">
                  <a
                    href={bananaBlocksTxUrl(failure.txid)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline-offset-2 hover:underline"
                  >
                    {formatShortTxid(failure.txid)}
                  </a>{' '}
                  <span className="text-destructive">{failure.reason}</span>
                </p>
              ))}
            </div>
          )}
        </LiquidGlassCard>
      )}

      {events.length > 0 && (
        <LiquidGlassCard interactive={false} className="rounded-3xl p-4">
          <div
            ref={logRef}
            className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-3 space-y-1 max-h-[28rem] overflow-y-auto"
          >
            {events.map((event, index) => (
              <p
                key={`${index}-${event.at}`}
                className={cn(
                  'text-xs font-mono break-all',
                  event.level === 'error' && 'text-destructive',
                  event.level === 'warn' && 'text-amber-700 dark:text-amber-400'
                )}
              >
                <span className="text-muted-foreground">{formatTime(event.at)}</span>{' '}
                <span className="text-muted-foreground/80">[{event.phase}]</span>{' '}
                {event.message}
              </p>
            ))}
          </div>
        </LiquidGlassCard>
      )}
    </div>
  )
}
