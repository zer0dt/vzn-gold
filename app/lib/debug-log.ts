/**
 * Verbose payload logging for the mint path is opt-in.
 *
 * The mint path emits several KB of structured logs per request across the client, the
 * route handlers and the BEEF builder. On Lambda every CloudWatch write costs both latency
 * and money, so full payloads (candidate lists, UTXO dumps, response bodies) are gated here
 * while timing numbers stay on unconditionally.
 *
 * Enable in production with `NEXT_PUBLIC_MINT_DEBUG_LOGS=1`.
 */
export const isMintDebugLoggingEnabled =
  process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_MINT_DEBUG_LOGS === '1'

export function debugLog(message: string, ...payload: unknown[]): void {
  if (!isMintDebugLoggingEnabled) {
    return
  }

  console.log(message, ...payload)
}

export function debugWarn(message: string, ...payload: unknown[]): void {
  if (!isMintDebugLoggingEnabled) {
    return
  }

  console.warn(message, ...payload)
}
