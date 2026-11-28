import { ONESAT_MAINNET_CONTENT_URL } from '@1sat/types'

const CONTENT_OUTPOINT_RE =
  /(?:^|\/)(?:content|media)\/([0-9a-f]{64})_([0-9]{1,4})(?:\?|$)/i

export type BapMediaOutpoint = { txid: string; vout: string }

/** Canonical 1Sat content CDN URL. */
export function onesatContentUrl(txid: string, vout: number | string): string {
  return `${ONESAT_MAINNET_CONTENT_URL}/${txid.toLowerCase()}_${vout}`
}

/** Local media proxy — raw-tx extract when the 1Sat CDN is not indexed yet. */
export function mediaProxyUrl(txid: string, vout: number | string): string {
  return `/api/media/${txid.toLowerCase()}_${vout}`
}

/** Extract inscription outpoint from 1sat://, b://, CDN, or /api/media URLs. */
export function parseBapMediaOutpoint(
  value: string | null | undefined
): BapMediaOutpoint | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const oneSat = trimmed.match(/^1sat:\/\/([a-fA-F0-9]+)\.(\d+)$/)
  if (oneSat) return { txid: oneSat[1]!.toLowerCase(), vout: oneSat[2]! }

  // B protocol file reference (`b://<txid>`), as published by HandCash Desktop.
  const bFile = trimmed.match(/^b:\/\/([a-fA-F0-9]{64})(?:[._](\d+))?$/)
  if (bFile) return { txid: bFile[1]!.toLowerCase(), vout: bFile[2] ?? '0' }

  const outpoint = trimmed.match(CONTENT_OUTPOINT_RE)
  if (outpoint) return { txid: outpoint[1]!.toLowerCase(), vout: outpoint[2]! }

  return null
}

/**
 * Map BAP media to the canonical browser/CDN URL.
 * Inscriptions → `https://api.1sat.app/content/{txid}_{vout}`.
 * Hosted HTTPS (storage fallback) stays as-is.
 */
export function resolveBapMediaUrl(
  value: string | null | undefined
): string | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const outpoint = parseBapMediaOutpoint(trimmed)
  if (outpoint) {
    return onesatContentUrl(outpoint.txid, outpoint.vout)
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }

  return trimmed
}

/** `/api/media/...` fallback for an inscription URL (null for plain HTTPS uploads). */
export function bapMediaFallbackUrl(
  value: string | null | undefined
): string | null {
  const outpoint = parseBapMediaOutpoint(value)
  if (!outpoint) return null
  return mediaProxyUrl(outpoint.txid, outpoint.vout)
}
