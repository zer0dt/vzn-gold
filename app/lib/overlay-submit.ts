import { Transaction as SdkTransaction } from '@bsv/sdk'

import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export function normalizeOverlayTopics(topics: unknown, fallbackTopic: string): string[] {
  if (typeof topics === 'string' && topics.trim().length > 0) {
    return [topics.trim()]
  }

  if (Array.isArray(topics)) {
    const normalized = topics
      .filter((topic): topic is string => typeof topic === 'string')
      .map((topic) => topic.trim())
      .filter(Boolean)

    if (normalized.length > 0) {
      return normalized
    }
  }

  return [fallbackTopic]
}

/**
 * BEEF to submit. Prefer the byte form: it skips a hex decode and a full BEEF re-parse for a
 * txid the caller already computed while assembling it.
 */
export type OverlaySubmitBeef = string | { bytes: number[]; txid: string }

export async function submitBeefToOverlay(
  beef: OverlaySubmitBeef,
  topics: unknown
): Promise<{
  txid: string
  topics: string[]
  overlay: unknown
  status: number
  ok: boolean
  elapsedMs: number
}> {
  const startedAt = Date.now()
  const { txid, body } =
    typeof beef === 'string'
      ? { txid: SdkTransaction.fromHexBEEF(beef).id('hex'), body: Buffer.from(beef, 'hex') }
      : { txid: beef.txid, body: Buffer.from(beef.bytes) }
  const stackUrl = getOneSatStackUrl()
  const overlayTopics = normalizeOverlayTopics(topics, `tm_${txid}_0`)
  const upstream = await fetch(`${stackUrl}/1sat/bsv21/overlay/submit`, {
    method: 'POST',
    headers: overlayUpstreamHeaders(stackUrl, {
      'Content-Type': 'application/octet-stream',
      'x-topics': overlayTopics.join(','),
    }),
    body,
  })

  const text = await upstream.text()
  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    payload = { raw: text }
  }

  let admittedCount: number | null = null
  if (upstream.ok && payload && typeof payload === 'object' && !Array.isArray(payload)) {
    const steak = payload as Record<string, unknown>
    let matchedTopic = false
    let totalAdmitted = 0
    for (const topic of overlayTopics) {
      const entry = steak[topic]
      if (entry && typeof entry === 'object' && 'outputsToAdmit' in entry) {
        matchedTopic = true
        const list = (entry as { outputsToAdmit?: unknown }).outputsToAdmit
        if (Array.isArray(list)) {
          totalAdmitted += list.length
        }
      }
    }
    if (matchedTopic) {
      admittedCount = totalAdmitted
    }
  }

  if (upstream.ok && admittedCount === 0) {
    return {
      txid,
      topics: overlayTopics,
      overlay: {
        error: 'Duplicate transaction: overlay admitted 0 new outputs (already spent or already indexed)',
        steak: payload,
      },
      status: 409,
      ok: false,
      elapsedMs: Date.now() - startedAt,
    }
  }

  return {
    txid,
    topics: overlayTopics,
    overlay: payload,
    status: upstream.status,
    ok: upstream.ok,
    elapsedMs: Date.now() - startedAt,
  }
}
