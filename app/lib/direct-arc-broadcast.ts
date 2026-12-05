import { Transaction as SdkTransaction } from '@bsv/sdk'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'

const BITAILS_BROADCAST_URL = 'https://api.bitails.io/tx/broadcast'
const WOC_BROADCAST_URL = 'https://api.whatsonchain.com/v1/bsv/main/tx/raw'

export type DirectArcBroadcastResult = {
  txid: string
  status: 'accepted' | 'already-known'
  arc?: Record<string, string>
}

export class DirectArcBroadcastError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: Record<string, unknown>
  ) {
    super(message)
    this.name = 'DirectArcBroadcastError'
  }
}

function errorDetails(error: unknown): Record<string, unknown> {
  if (!error || typeof error !== 'object') return { message: String(error) }
  const candidate = error as Record<string, unknown>
  const details: Record<string, unknown> = {
    ...(error instanceof Error ? { name: error.name, message: error.message } : {}),
  }
  for (const key of ['status', 'statusCode', 'code', 'type', 'detail', 'details']) {
    if (candidate[key] !== undefined) details[key] = candidate[key]
  }
  return details
}

function isAlreadyKnownText(text: string): boolean {
  return /already in mempool|txn-already-known|txn-already-in-mempool|already known|duplicate|already exists/.test(
    text.toLowerCase()
  )
}

function extractMessageFromBody(body: string): string {
  const trimmed = body.trim()
  if (!trimmed) return 'Empty broadcast error response'
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>
    const err = parsed.error
    if (typeof err === 'string' && err.trim()) return err.trim()
    if (err && typeof err === 'object') {
      const errObj = err as Record<string, unknown>
      for (const key of ['message', 'detail', 'description']) {
        if (typeof errObj[key] === 'string' && errObj[key].trim()) {
          return errObj[key].trim()
        }
      }
    }
    for (const key of ['message', 'detail', 'description', 'title']) {
      if (typeof parsed[key] === 'string' && parsed[key].trim()) {
        return parsed[key].trim()
      }
    }
  } catch {
    // plain text body
  }
  return trimmed.slice(0, 300)
}

async function broadcastViaBitails(
  rawtx: string,
  expectedTxid: string
): Promise<DirectArcBroadcastResult> {
  const response = await fetch(BITAILS_BROADCAST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: rawtx }),
  })

  const bodyText = await response.text()
  if (!response.ok) {
    const message = extractMessageFromBody(bodyText)
    if (isAlreadyKnownText(message)) {
      return {
        txid: expectedTxid,
        status: 'already-known',
        arc: { provider: 'bitails', message },
      }
    }
    throw new Error(`Bitails (${response.status}): ${message}`)
  }

  let parsed: Record<string, unknown> = {}
  try {
    parsed = JSON.parse(bodyText) as Record<string, unknown>
  } catch {
    throw new Error(`Bitails returned invalid JSON: ${bodyText.slice(0, 200)}`)
  }

  if (parsed.error || parsed.message || parsed.description) {
    const message = extractMessageFromBody(bodyText)
    if (isAlreadyKnownText(message)) {
      return {
        txid: expectedTxid,
        status: 'already-known',
        arc: { provider: 'bitails', message },
      }
    }
    throw new Error(`Bitails rejected tx: ${message}`)
  }

  const returnedTxid =
    typeof parsed.txid === 'string' ? parsed.txid.trim().toLowerCase() : ''
  if (!/^[0-9a-f]{64}$/.test(returnedTxid)) {
    throw new Error(`Bitails did not return a valid txid: ${bodyText.slice(0, 200)}`)
  }
  if (returnedTxid !== expectedTxid) {
    throw new Error(
      `Bitails returned unexpected txid ${returnedTxid} (expected ${expectedTxid})`
    )
  }

  return {
    txid: returnedTxid,
    status: 'accepted',
    arc: { provider: 'bitails', txid: returnedTxid },
  }
}

async function broadcastViaWoc(
  rawtx: string,
  expectedTxid: string
): Promise<DirectArcBroadcastResult> {
  const response = await fetchWhatsOnChain(WOC_BROADCAST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ txhex: rawtx }),
  })

  const bodyText = await response.text()
  if (!response.ok) {
    const message = extractMessageFromBody(bodyText)
    if (isAlreadyKnownText(message)) {
      return {
        txid: expectedTxid,
        status: 'already-known',
        arc: { provider: 'whatsonchain', message },
      }
    }
    throw new Error(`WhatsOnChain (${response.status}): ${message}`)
  }

  const cleaned = bodyText.trim().replace(/^"|"$/g, '').toLowerCase()
  const returnedTxid = /^[0-9a-f]{64}$/.test(cleaned) ? cleaned : expectedTxid

  return {
    txid: returnedTxid,
    status: 'accepted',
    arc: { provider: 'whatsonchain', txid: returnedTxid },
  }
}

/**
 * Broadcast a transaction extracted from BEEF via Bitails with WhatsOnChain
 * fallback (TAAL ARC `api.taal.com/arc` was shut down).
 */
export async function broadcastBeefDirectToArc(
  beef: string | number[]
): Promise<DirectArcBroadcastResult> {
  let tx: SdkTransaction
  try {
    tx =
      typeof beef === 'string'
        ? SdkTransaction.fromHexBEEF(beef)
        : SdkTransaction.fromBEEF(beef)
  } catch (error) {
    throw new DirectArcBroadcastError(
      'Invalid BEEF format',
      400,
      errorDetails(error)
    )
  }

  const txid = tx.id('hex').toLowerCase()
  const rawtx = tx.toHex()

  console.log('[broadcast] submitting raw tx via Bitails (WOC fallback)', {
    txid,
    rawBytes: rawtx.length / 2,
  })

  const errors: string[] = []

  try {
    return await broadcastViaBitails(rawtx, txid)
  } catch (bitailsError) {
    const message =
      bitailsError instanceof Error ? bitailsError.message : String(bitailsError)
    errors.push(message)
    console.warn('[broadcast] Bitails failed, trying WhatsOnChain:', message)
  }

  try {
    return await broadcastViaWoc(rawtx, txid)
  } catch (wocError) {
    const message =
      wocError instanceof Error ? wocError.message : String(wocError)
    errors.push(message)
    console.warn('[broadcast] WhatsOnChain fallback failed:', message)
  }

  throw new DirectArcBroadcastError(errors.join(' | '), 502, {
    txid,
    errors,
  })
}
