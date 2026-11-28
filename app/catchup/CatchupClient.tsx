'use client'

import { Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { wocTxUrl } from '@/app/lib/explorer'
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
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Walks the minter outputs the BSV-21 overlay still calls live, asks
        WhatsOnChain which were spent, and submits each spending transaction to
        the overlay. Repeats until the chain and the overlay agree, then audits
        every mint for its two minter outputs and its reward, and resubmits any
        mint the overlay only partly indexed. The tree is built from overlay
        history, so it picks these up on its next load. Dry run only reports.
      </p>

      <div className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="catchup-secret">Backfill secret</Label>
          <Input
            id="catchup-secret"
            type="password"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            autoComplete="off"
            disabled={running !== null}
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => run('dry')}
            disabled={!secret.trim() || running !== null}
          >
            {running === 'dry' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Dry run
          </Button>
          <Button
            type="button"
            onClick={() => run('live')}
            disabled={!secret.trim() || running !== null}
          >
            {running === 'live' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Run catch-up
          </Button>
          {running !== null && (
            <Button type="button" variant="ghost" onClick={() => abortRef.current?.abort()}>
              Stop watching
            </Button>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {result && (
        <div className="rounded-md border border-border px-3 py-3 space-y-2 text-sm">
          <p>
            {result.dryRun ? 'Dry run' : 'Catch-up'} stopped:{' '}
            <span className="font-mono">{result.stoppedBecause}</span>
          </p>
          <p className="text-muted-foreground">
            {result.rounds} round(s), {result.submitted} submitted, {result.failed} failed
          </p>
          {result.audit && (
            <p className="text-muted-foreground">
              {result.audit.mintCount} mints, {result.audit.liveOutputCount} live minters (expect{' '}
              {result.audit.mintCount + 1}), {result.audit.rewardOutputs} rewards totalling{' '}
              {result.audit.rewardTokens} tokens
              {result.repaired ? `, ${result.repaired} partly indexed mint(s) resubmitted` : ''}
            </p>
          )}
          {result.audit && result.audit.incomplete.length > 0 && (
            <div className="space-y-1">
              {result.audit.incomplete.map((mint) => (
                <p key={mint.txid} className="text-xs font-mono break-all">
                  <a
                    href={wocTxUrl(mint.txid)}
                    target="_blank"
                    rel="noreferrer"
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
          {result.failures.length > 0 && (
            <div className="space-y-1">
              {result.failures.map((failure) => (
                <p key={failure.txid} className="text-xs font-mono break-all">
                  <a
                    href={wocTxUrl(failure.txid)}
                    target="_blank"
                    rel="noreferrer"
                    className="underline-offset-2 hover:underline"
                  >
                    {formatShortTxid(failure.txid)}
                  </a>{' '}
                  <span className="text-destructive">{failure.reason}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {events.length > 0 && (
        <div
          ref={logRef}
          className="rounded-md border bg-muted/30 px-3 py-2 space-y-1 max-h-[28rem] overflow-y-auto"
        >
          {events.map((event, index) => (
            <p
              key={`${index}-${event.at}`}
              className={cn(
                'text-xs font-mono break-all',
                event.level === 'error' && 'text-destructive',
                event.level === 'warn' && 'text-yellow-600 dark:text-yellow-500'
              )}
            >
              <span className="text-muted-foreground">{formatTime(event.at)}</span>{' '}
              {event.message}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}
