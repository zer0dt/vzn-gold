'use client'

import { Loader2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Textarea } from '@/app/components/ui/textarea'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/app/components/ui/table'
import type {
  FindLocksStreamEvent,
  FoundLock,
} from '@/app/lib/bip38/lock-scan'
import {
  decryptBip38ToWif,
  paymentIdentityFromWif,
} from '@/app/lib/bip38/decrypt'
import { wocAddressUrl, wocTxUrl } from '@/app/lib/explorer'
import type { BatchUnlockProgressEvent } from '@/app/lib/unlockCoins'
import {
  LOCK_LIKE_MINT_LOCK_VOUT,
  unlockCoinsBatchWif,
} from '@/app/lib/unlockCoins'
import { cn, formatSatsAbbreviated, formatShortTxid } from '@/app/lib/utils'

type Identity = {
  wif: string
  address: string
  pkhHex: string
}

type UnlockPhase = 'idle' | 'building_tx' | 'broadcasting'

export default function Bip38Client() {
  const [encryptedKey, setEncryptedKey] = useState('')
  const [password, setPassword] = useState('')
  const [decryptProgress, setDecryptProgress] = useState<number | null>(null)
  const [decryptError, setDecryptError] = useState<string | null>(null)
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [showPrivateKey, setShowPrivateKey] = useState(false)
  const [copiedPrivateKey, setCopiedPrivateKey] = useState(false)

  const [manualTxids, setManualTxids] = useState('')
  const [locks, setLocks] = useState<FoundLock[]>([])
  const [scanMeta, setScanMeta] = useState<{
    scannedHistory: number
    scannedCandidates: number
  } | null>(null)
  const [isScanning, setIsScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState<{
    percent: number
    message: string
  } | null>(null)
  const [scanError, setScanError] = useState<string | null>(null)
  const [blockHeight, setBlockHeight] = useState(0)

  const [activeView, setActiveView] = useState<'locked' | 'unlockable'>(
    'unlockable'
  )
  const [isUnlocking, setIsUnlocking] = useState(false)
  const [unlockPhase, setUnlockPhase] = useState<UnlockPhase>('idle')
  const [unlockLogs, setUnlockLogs] = useState<string[]>([])
  const [unlockError, setUnlockError] = useState<string | null>(null)
  const [unlockTxid, setUnlockTxid] = useState<string | null>(null)

  const addLog = (line: string) => {
    setUnlockLogs((prev) => [...prev, line])
  }

  const { unlockable, stillLocked, spent } = useMemo(() => {
    const unlockableRows: FoundLock[] = []
    const lockedRows: FoundLock[] = []
    const spentRows: FoundLock[] = []
    for (const lock of locks) {
      if (lock.spent) {
        spentRows.push(lock)
        continue
      }
      if (blockHeight > 0 && lock.unlockHeight <= blockHeight - 1) {
        unlockableRows.push(lock)
      } else {
        lockedRows.push(lock)
      }
    }
    return {
      unlockable: unlockableRows,
      stillLocked: lockedRows,
      spent: spentRows,
    }
  }, [locks, blockHeight])

  const totalUnlockableSats = unlockable.reduce((sum, row) => sum + row.satoshis, 0)

  const scanForIdentity = async (next: Identity) => {
    setIsScanning(true)
    setScanProgress({ percent: 1, message: 'Starting scan…' })
    setScanError(null)
    setUnlockError(null)
    setUnlockTxid(null)
    try {
      let tip = blockHeight
      setScanProgress({ percent: 2, message: 'Fetching chain tip…' })
      const heightRes = await fetch('/api/block-height?fresh=1', {
        cache: 'no-store',
      })
      if (heightRes.ok) {
        const heightJson = (await heightRes.json()) as { height?: number }
        if (typeof heightJson.height === 'number') {
          tip = heightJson.height
          setBlockHeight(heightJson.height)
        }
      }

      const extraTxids = manualTxids
        .split(/[\s,]+/)
        .map((part) => part.trim().toLowerCase())
        .filter((part) => /^[0-9a-f]{64}$/.test(part))

      setScanProgress({
        percent: 3,
        message: 'Scanning WhatsOnChain for locked UTXOs…',
      })
      const response = await fetch('/api/bip38/find-locks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          address: next.address,
          pkhHex: next.pkhHex,
          txids: extraTxids,
          stream: true,
        }),
      })

      if (!response.ok || !response.body) {
        const fallback = (await response.json().catch(() => ({}))) as {
          error?: string
        }
        throw new Error(
          fallback.error || `Scan failed (${response.status})`
        )
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let found: FoundLock[] = []
      let scannedHistory = 0
      let scannedCandidates = 0
      let streamError: string | null = null

      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed) continue
          let event: FindLocksStreamEvent
          try {
            event = JSON.parse(trimmed) as FindLocksStreamEvent
          } catch {
            continue
          }
          if (event.type === 'progress') {
            setScanProgress({
              percent: event.percent,
              message: event.message,
            })
            continue
          }
          if (event.type === 'error') {
            streamError = event.error
            continue
          }
          if (event.type === 'done') {
            found = Array.isArray(event.locks) ? event.locks : []
            scannedHistory = event.scannedHistory
            scannedCandidates = event.scannedCandidates
          }
        }
      }

      if (streamError) {
        throw new Error(streamError)
      }

      setLocks(found)
      setScanMeta({ scannedHistory, scannedCandidates })
      const hasReady = found.some(
        (lock) => !lock.spent && tip > 0 && lock.unlockHeight <= tip - 1
      )
      setActiveView(hasReady ? 'unlockable' : 'locked')
      setScanProgress({
        percent: 100,
        message: `Found ${found.length} lock${found.length === 1 ? '' : 's'}`,
      })
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'Scan failed')
      setScanProgress(null)
    } finally {
      setIsScanning(false)
      // Keep the final 100% message briefly readable, then clear.
      window.setTimeout(() => {
        setScanProgress((prev) => (prev?.percent === 100 ? null : prev))
      }, 1200)
    }
  }

  const handleDecrypt = async () => {
    setDecryptError(null)
    setDecryptProgress(0)
    setIdentity(null)
    setShowPrivateKey(false)
    setCopiedPrivateKey(false)
    setLocks([])
    setScanMeta(null)
    setUnlockTxid(null)
    setUnlockLogs([])
    try {
      const wif = await decryptBip38ToWif(
        encryptedKey,
        password,
        setDecryptProgress
      )
      const next = paymentIdentityFromWif(wif)
      setIdentity(next)
      setPassword('')
      setDecryptProgress(null)
      await scanForIdentity(next)
    } catch (error) {
      setDecryptProgress(null)
      setDecryptError(
        error instanceof Error ? error.message : 'Failed to decrypt BIP38 key'
      )
    }
  }

  const handleScan = async () => {
    if (!identity) return
    await scanForIdentity(identity)
  }

  const handleUnlock = async () => {
    if (!identity || unlockable.length === 0) return
    setIsUnlocking(true)
    setUnlockPhase('building_tx')
    setUnlockError(null)
    setUnlockTxid(null)
    setUnlockLogs([])

    try {
      addLog(
        `Unlocking ${unlockable.length} lock(s) on vout ${LOCK_LIKE_MINT_LOCK_VOUT} → ${identity.address}`
      )

      const handleBuildProgress = (event: BatchUnlockProgressEvent) => {
        if (event.phase === 'fetch_complete') {
          addLog(
            `Fetched WOC chunk ${event.chunkIndex}/${event.chunkCount} (${event.fetchedTxids}/${event.totalTxids}).`
          )
          return
        }
        if (event.phase === 'spent_check_complete') {
          addLog(
            `Checked spend status ${event.chunkIndex}/${event.chunkCount} (${event.checkedOutpoints}/${event.totalOutpoints}).`
          )
          return
        }
        if (event.phase === 'inputs_ready') {
          addLog(
            `Prepared ${event.validInputs} input(s); skipped ${event.skippedCount}.`
          )
          return
        }
        if (event.phase === 'signing_progress') {
          addLog(`Signed ${event.signedInputs}/${event.inputCount}.`)
        }
      }

      const { rawtx, details } = await unlockCoinsBatchWif(
        identity.wif,
        identity.address,
        unlockable.map((lock) => ({ txid: lock.txid })),
        handleBuildProgress
      )

      if (!rawtx || details.inputCount === 0) {
        throw new Error('No valid unlockable inputs found on-chain')
      }

      addLog(
        `Built ${formatShortTxid(details.txid)} (${details.inputCount} in, fee ${details.feeSatoshis.toLocaleString()} sats).`
      )

      setUnlockPhase('broadcasting')
      addLog('Broadcasting via BEEF + ARC…')
      const beefRes = await fetch('/api/beef-cache', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawtx,
          knownTxids: details.includedTxids,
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
      const txid = broadcastJson.txid?.trim()
      if (!txid) {
        throw new Error('No TXID returned from ARC broadcast')
      }
      setUnlockTxid(txid)
      addLog(`Broadcast ok — ${formatShortTxid(txid)}`)

      // Mark unlocked rows spent locally so the table updates immediately.
      setLocks((prev) =>
        prev.map((lock) =>
          details.includedTxids.includes(lock.txid)
            ? { ...lock, spent: true, spentTxid: txid }
            : lock
        )
      )
    } catch (error) {
      setUnlockError(
        error instanceof Error ? error.message : 'Unlock failed'
      )
    } finally {
      setIsUnlocking(false)
      setUnlockPhase('idle')
    }
  }

  const clearSession = () => {
    setIdentity(null)
    setEncryptedKey('')
    setPassword('')
    setShowPrivateKey(false)
    setCopiedPrivateKey(false)
    setLocks([])
    setScanMeta(null)
    setScanProgress(null)
    setUnlockLogs([])
    setUnlockTxid(null)
    setUnlockError(null)
    setScanError(null)
    setDecryptError(null)
  }

  const copyPrivateKey = async () => {
    if (!identity) return
    try {
      await navigator.clipboard.writeText(identity.wif)
      setCopiedPrivateKey(true)
      window.setTimeout(() => setCopiedPrivateKey(false), 1500)
    } catch {
      setShowPrivateKey(true)
    }
  }

  const rows = activeView === 'unlockable' ? unlockable : stillLocked

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Decrypt a legacy BIP38 payment key locally, scan WhatsOnChain for gated
        lock outputs belonging to that address, then unlock mature coins the same
        way as the vault. The password never leaves your browser.
      </p>

      {!identity ? (
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="bip38-key">BIP38 encrypted payment key</Label>
            <Textarea
              id="bip38-key"
              value={encryptedKey}
              onChange={(event) => setEncryptedKey(event.target.value)}
              placeholder="6P…"
              rows={3}
              className="font-mono text-sm"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="bip38-password">Password</Label>
            <Input
              id="bip38-password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
            />
          </div>
          {decryptProgress !== null && (
            <p className="text-sm text-muted-foreground">
              Decrypting… {decryptProgress}%
            </p>
          )}
          {decryptError && (
            <p className="text-sm text-destructive">{decryptError}</p>
          )}
          <Button
            type="button"
            onClick={handleDecrypt}
            disabled={!encryptedKey.trim() || !password || decryptProgress !== null}
          >
            {decryptProgress !== null ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Decrypting
              </>
            ) : (
              'Decrypt key'
            )}
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          <div className="rounded-md border border-border px-3 py-3 space-y-1">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">
              Payment address
            </p>
            <a
              href={wocAddressUrl(identity.address)}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-sm break-all underline-offset-2 hover:underline"
            >
              {identity.address}
            </a>
            <p className="text-xs text-muted-foreground font-mono">
              pkh {identity.pkhHex}
            </p>
            <div className="pt-2 space-y-2">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowPrivateKey((prev) => !prev)}
                >
                  {showPrivateKey ? 'Hide private key' : 'Show private key'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={copyPrivateKey}
                >
                  {copiedPrivateKey ? 'Copied' : 'Copy WIF'}
                </Button>
              </div>
              {showPrivateKey && (
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">
                    Payment key (WIF) — keep this private. Anyone with it can
                    spend funds locked to this address.
                  </p>
                  <p className="font-mono text-sm break-all select-all rounded-md bg-muted/50 px-2 py-2">
                    {identity.wif}
                  </p>
                </div>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1 px-0 h-auto"
              onClick={clearSession}
            >
              Clear decrypted key from memory
            </Button>
          </div>

          <div className="space-y-2">
            <Label htmlFor="manual-txids">
              Extra mint txids (optional, one per line)
            </Label>
            <Textarea
              id="manual-txids"
              value={manualTxids}
              onChange={(event) => setManualTxids(event.target.value)}
              placeholder="Paste mint txids if address history misses them"
              rows={3}
              className="font-mono text-sm"
              spellCheck={false}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" onClick={handleScan} disabled={isScanning}>
              {isScanning ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Scanning…
                </>
              ) : (
                'Find locked UTXOs'
              )}
            </Button>
            {blockHeight > 0 && (
              <span className="text-sm text-muted-foreground">
                Tip height {blockHeight.toLocaleString()}
              </span>
            )}
          </div>

          {scanProgress && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                <span className="min-w-0 truncate">{scanProgress.message}</span>
                <span className="shrink-0 font-mono tabular-nums">
                  {scanProgress.percent}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-foreground transition-[width] duration-300 ease-out"
                  style={{ width: `${Math.max(2, scanProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {scanError && <p className="text-sm text-destructive">{scanError}</p>}

          {scanMeta && (
            <p className="text-sm text-muted-foreground">
              Scanned {scanMeta.scannedHistory} history tx
              {scanMeta.scannedHistory === 1 ? '' : 's'} (
              {scanMeta.scannedCandidates} candidates) · found {locks.length}{' '}
              lock{locks.length === 1 ? '' : 's'}
              {spent.length > 0 ? ` · ${spent.length} already spent` : ''}
            </p>
          )}

          {locks.length > 0 && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={activeView === 'unlockable' ? 'default' : 'outline'}
                  onClick={() => setActiveView('unlockable')}
                >
                  Ready ({unlockable.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={activeView === 'locked' ? 'default' : 'outline'}
                  onClick={() => setActiveView('locked')}
                >
                  Still locked ({stillLocked.length})
                </Button>
              </div>

              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Mint</TableHead>
                      <TableHead>Unlock height</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 ? (
                      <TableRow>
                        <TableCell
                          colSpan={3}
                          className="text-center text-muted-foreground"
                        >
                          Nothing in this list.
                        </TableCell>
                      </TableRow>
                    ) : (
                      rows.map((lock) => (
                        <TableRow key={`${lock.txid}.${lock.vout}`}>
                          <TableCell>
                            <a
                              href={wocTxUrl(lock.txid)}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-sm underline-offset-2 hover:underline"
                            >
                              {formatShortTxid(lock.txid, {
                                headChars: 8,
                                tailChars: 4,
                              })}
                            </a>
                            <span className="ml-2 text-xs text-muted-foreground">
                              .{lock.vout} · {lock.source}
                            </span>
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {lock.unlockHeight.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right font-mono text-sm">
                            {formatSatsAbbreviated(lock.satoshis)}
                          </TableCell>
                        </TableRow>
                      ))
                    )}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  onClick={handleUnlock}
                  disabled={isUnlocking || unlockable.length === 0}
                >
                  {isUnlocking ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      {unlockPhase === 'broadcasting'
                        ? 'Broadcasting…'
                        : 'Building unlock…'}
                    </>
                  ) : (
                    `Unlock ${unlockable.length} (${formatSatsAbbreviated(totalUnlockableSats)})`
                  )}
                </Button>
              </div>
            </div>
          )}

          {unlockError && (
            <p className="text-sm text-destructive">{unlockError}</p>
          )}
          {unlockTxid && (
            <p className="text-sm">
              Unlocked{' '}
              <a
                href={wocTxUrl(unlockTxid)}
                target="_blank"
                rel="noreferrer"
                className={cn('font-mono underline-offset-2 hover:underline')}
              >
                {formatShortTxid(unlockTxid)}
              </a>
            </p>
          )}
          {unlockLogs.length > 0 && (
            <div className="rounded-md border bg-muted/30 px-3 py-2 space-y-1 max-h-48 overflow-y-auto">
              {unlockLogs.map((line, index) => (
                <p key={`${index}-${line}`} className="text-xs font-mono">
                  {line}
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
