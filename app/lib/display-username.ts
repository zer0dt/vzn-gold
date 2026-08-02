/** Truncate long identifiers (BAP IDs, addresses) for UI display. */
export function shortenIdentifier(
  value: string,
  head = 6,
  tail = 4
): string {
  const trimmed = value.trim()
  if (trimmed.length <= head + tail + 1) return trimmed
  return `${trimmed.slice(0, head)}…${trimmed.slice(-tail)}`
}

/**
 * BAP IDs are base58(ripemd160(...)) ≈ 27–28 chars. Custom usernames are
 * usually shorter or include `_` / `-`.
 */
export function isBapIdLikeUsername(
  value: string | null | undefined,
  bapId?: string | null
): boolean {
  if (!value) return false
  const trimmed = value.trim()
  if (bapId && trimmed === bapId.trim()) return true
  return /^[1-9A-HJ-NP-Za-km-z]{20,34}$/.test(trimmed)
}

/** Display label for profile chrome — truncates BAP-ID defaults. */
export function formatProfileDisplayName(
  username: string | null | undefined,
  opts?: { bapId?: string | null; fallback?: string }
): string {
  const raw = (username || opts?.fallback || '').trim()
  if (!raw) return opts?.fallback || 'User'
  if (isBapIdLikeUsername(raw, opts?.bapId)) {
    return shortenIdentifier(raw)
  }
  return raw
}
