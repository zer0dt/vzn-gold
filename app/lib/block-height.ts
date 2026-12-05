import { unstable_cache } from 'next/cache'

import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const WOC_CHAIN_INFO = 'https://api.whatsonchain.com/v1/bsv/main/chain/info'
const CHAINTRACKS_TIMEOUT_MS = 2_500
const WOC_TIMEOUT_MS = 4_000

function parseHeight(payload: unknown): number {
  if (!payload || typeof payload !== 'object') return 0
  const record = payload as Record<string, unknown>
  for (const key of ['height', 'blocks', 'blockHeight']) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value)
    }
  }
  return 0
}

/**
 * Fetch the live chain tip height. Prefers 1sat-stack's local chaintracks endpoint
 * (`/1sat/chaintracks/height`) before falling back to WhatsOnChain.
 */
export async function fetchLiveBlockHeight(options?: { noStore?: boolean }): Promise<number> {
  const fetchCacheInit: RequestInit = options?.noStore ? { cache: 'no-store' } : {}
  const stackUrl = getOneSatStackUrl()

  try {
    const response = await fetch(`${stackUrl}/1sat/chaintracks/height`, {
      ...fetchCacheInit,
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
      signal: AbortSignal.timeout(CHAINTRACKS_TIMEOUT_MS),
    })
    if (response.ok) {
      const height = parseHeight(await response.json())
      if (height > 0) return height
    }
  } catch {
    // Fall through to WhatsOnChain when chaintracks is unreachable.
  }

  try {
    const response = await fetch(WOC_CHAIN_INFO, {
      ...fetchCacheInit,
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(WOC_TIMEOUT_MS),
    })
    if (!response.ok) return 0
    return parseHeight(await response.json())
  } catch {
    return 0
  }
}

const getCachedBlockHeightInner = unstable_cache(
  async () => fetchLiveBlockHeight({ noStore: true }),
  ['vzn-block-height'],
  { revalidate: 30, tags: ['block-height'] }
)

/**
 * Shared server-cached chain tip height (OpenNext S3/DynamoDB incremental cache, 10s TTL).
 */
export async function getCachedBlockHeight(): Promise<number> {
  return getCachedBlockHeightInner()
}
