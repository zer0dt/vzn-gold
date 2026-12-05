import { Transaction } from '@bsv/sdk'
import { revalidateTag, unstable_cache } from 'next/cache'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { NextResponse } from 'next/server'

import { isBsv21MinterPoolOp } from '@/app/lib/bsv21-minter-pool'
import { getRawTransactionHexForTxid } from '@/app/lib/beef-cache'
import { decodeBrc162 } from '@/app/lib/brc162'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const NETWORK_STATS_CACHE_TAG = 'network-stats'
const UNVERSIONED_REVALIDATE_SECONDS = 30
const VERSIONED_REVALIDATE_SECONDS = 300
const REFRESH_REVALIDATE_COOLDOWN_MS = 3_000
const VERSION_OUTPOINT_RE = /^[0-9a-f]{64}[._]\d+$/i
const OVERLAY_UNSPENT_PAGE_SIZE = 1000
const OVERLAY_UNSPENT_MAX_PAGES = 50
const IMMUTABLE_REVALIDATE_SECONDS = 60 * 60 * 24 * 365

let lastRefreshRevalidateAt = 0

type GorillaTokenInfoResponse = {
  amt?: string
  sym?: string
  data?: {
    insc?: {
      json?: {
        lim?: string | number
      }
    }
  }
}

type OverlayOutputData = {
  txid?: string
  vout?: number
  outputIndex?: number
  outpoint?: string
  data?: {
    bsv21?: {
      address?: string
      amt?: string
      id?: string
      op?: string
      sym?: string
    }
  }
}

function parseMintLimitPerLock(tokenInfo: GorillaTokenInfoResponse): number | null {
  const lim = tokenInfo.data?.insc?.json?.lim
  if (typeof lim === 'number' && Number.isFinite(lim) && lim > 0) return lim
  if (typeof lim === 'string' && lim.trim() !== '') {
    const n = Number(lim)
    if (Number.isFinite(n) && n > 0) return n
  }
  return null
}

function parseAmount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  throw new Error('Invalid token amount')
}

function overlayOutputIndex(output: OverlayOutputData): number | null {
  if (typeof output.vout === 'number') return output.vout
  if (typeof output.outputIndex === 'number') return output.outputIndex

  if (output.outpoint) {
    const separator = output.outpoint.includes('_') ? '_' : '.'
    const outputIndexText = output.outpoint.split(separator).at(-1)
    const outputIndex = Number(outputIndexText)
    if (Number.isInteger(outputIndex) && outputIndex >= 0) return outputIndex
  }

  return null
}

function isRemainingMinterOutput(output: OverlayOutputData, originId: string): boolean {
  const outputIndex = overlayOutputIndex(output)
  const bsv21 = output.data?.bsv21
  if (!bsv21) return false

  return (
    outputIndex !== null &&
    (outputIndex === 0 || outputIndex === 1) &&
    isBsv21MinterPoolOp(bsv21.op) &&
    bsv21.id === originId &&
    typeof bsv21.amt === 'string' &&
    /^[0-9]+$/.test(bsv21.amt) &&
    !bsv21.address
  )
}

/** Payee / wallet holdings: unspent transfer outputs with an address (mint rewards + later moves). */
function isPayeeTokenOutput(output: OverlayOutputData, originId: string): boolean {
  const bsv21 = output.data?.bsv21
  if (!bsv21) return false

  return (
    bsv21.id === originId &&
    bsv21.op?.toLowerCase() === 'transfer' &&
    typeof bsv21.address === 'string' &&
    bsv21.address.length > 0 &&
    typeof bsv21.amt === 'string' &&
    /^[0-9]+$/.test(bsv21.amt)
  )
}

type OverlaySupplyBreakdown = {
  /** Unspent minter-pool supply (vout 0/1, no address). */
  remainingFromMinters: number
  /** Unspent addressed token supply — actual minted/circulating to wallets. */
  mintedFromPayees: number
  /** Ticker from the first indexed output, when GorillaPool has no token record. */
  symbol: string
}

async function fetchSupplyBreakdownFromOverlay(
  originId: string
): Promise<OverlaySupplyBreakdown> {
  const stackUrl = getOneSatStackUrl()
  const outputs: Array<OverlayOutputData & { score?: number | string }> = []
  let from: string | null = null

  for (let page = 0; page < OVERLAY_UNSPENT_MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: String(OVERLAY_UNSPENT_PAGE_SIZE) })
    if (from) query.set('from', from)
    const url = `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/unspent?${query.toString()}`

    const response = await fetch(url, {
      method: 'GET',
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
      cache: 'no-store',
    })

    if (!response.ok) {
      throw new Error(`Failed to fetch overlay token outputs: ${response.status}`)
    }

    const pageRows = (await response.json()) as unknown
    if (!Array.isArray(pageRows)) {
      throw new Error('Overlay token outputs response was not an array')
    }
    outputs.push(...pageRows)
    if (pageRows.length < OVERLAY_UNSPENT_PAGE_SIZE) break

    const next = (pageRows.at(-1) as { score?: number | string } | undefined)?.score
    if (next === undefined || String(next) === from) break
    from = String(next)
  }

  let remainingFromMinters = 0
  let mintedFromPayees = 0
  let symbol = ''

  for (const output of outputs) {
    const overlayOutput = output as OverlayOutputData
    const bsv21 = overlayOutput.data?.bsv21
    const amt = bsv21?.amt
    if (typeof amt !== 'string' || !/^[0-9]+$/.test(amt)) continue
    if (!symbol && typeof bsv21?.sym === 'string') symbol = bsv21.sym.trim()

    if (isRemainingMinterOutput(overlayOutput, originId)) {
      remainingFromMinters += parseAmount(amt)
    } else if (isPayeeTokenOutput(overlayOutput, originId)) {
      mintedFromPayees += parseAmount(amt)
    }
  }

  return { remainingFromMinters, mintedFromPayees, symbol }
}

type CachedDeployMeta = {
  totalTokens: number
  symbol: string
  mintLimit: number
}

const deployMetaCache = new Map<string, CachedDeployMeta>()

/** Deploy output amount and symbol for a BRC-162 token GorillaPool does not index. */
async function totalFromBrc162Deploy(
  originId: string
): Promise<{ totalTokens: number | null; symbol: string } | null> {
  const originTxid = originId.includes('_') ? originId.split('_')[0] : originId
  if (!originTxid) return null
  try {
    const raw = await getRawTransactionHexForTxid(originTxid)
    const script = Transaction.fromHex(raw).outputs[0]?.lockingScript.toHex() ?? ''
    const decoded = decodeBrc162(script)
    const totalTokens = decoded?.amt ? parseAmount(decoded.amt) : null
    return { totalTokens, symbol: decoded?.sym || '' }
  } catch (error) {
    console.warn('network-stats: BRC-162 deploy total unavailable', error)
    return null
  }
}

/** Read deploy output amount & symbol directly from the local 1sat-stack BSV-21 index. */
async function totalFromOverlayDeploy(
  originId: string
): Promise<{ totalTokens: number; symbol: string } | null> {
  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/outputs/${encodeURIComponent(originId)}`
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
      cache: 'no-store',
    })
    if (!response.ok) return null
    const row = (await response.json()) as OverlayOutputData
    const bsv21 = row?.data?.bsv21
    if (!bsv21 || typeof bsv21.amt !== 'string' || !/^[0-9]+$/.test(bsv21.amt)) return null
    return {
      totalTokens: parseAmount(bsv21.amt),
      symbol: typeof bsv21.sym === 'string' ? bsv21.sym.trim() : '',
    }
  } catch {
    return null
  }
}

/** Resolve immutable deploy metadata once per originId (local 1sat-stack first, then BRC-162 raw tx / GorillaPool). */
async function resolveDeployMeta(
  originId: string,
  options?: { refresh?: boolean }
): Promise<CachedDeployMeta> {
  const cached = deployMetaCache.get(originId)
  if (cached) return cached

  const overlayDeploy = await totalFromOverlayDeploy(originId)
  if (overlayDeploy) {
    const meta: CachedDeployMeta = {
      totalTokens: overlayDeploy.totalTokens,
      symbol: overlayDeploy.symbol,
      mintLimit: 1000,
    }
    deployMetaCache.set(originId, meta)
    return meta
  }

  const brc162Deploy = await totalFromBrc162Deploy(originId)
  if (brc162Deploy && brc162Deploy.totalTokens !== null) {
    const meta: CachedDeployMeta = {
      totalTokens: brc162Deploy.totalTokens,
      symbol: brc162Deploy.symbol,
      mintLimit: 1000,
    }
    deployMetaCache.set(originId, meta)
    return meta
  }

  const tokenInfoUrl = `https://ordinals.gorillapool.io/api/bsv20/id/${originId}`
  const tokenInfoResponse = await fetch(
    tokenInfoUrl,
    options?.refresh
      ? { cache: 'no-store' as const }
      : { next: { revalidate: IMMUTABLE_REVALIDATE_SECONDS } }
  )
  const tokenInfo = tokenInfoResponse.ok
    ? ((await tokenInfoResponse.json()) as GorillaTokenInfoResponse)
    : null

  const gorillaTotal =
    tokenInfo?.amt !== undefined ? parseAmount(tokenInfo.amt) : null
  if (gorillaTotal === null) {
    throw new Error(`Failed to fetch token info: ${tokenInfoResponse.status}`)
  }

  const meta: CachedDeployMeta = {
    totalTokens: gorillaTotal,
    symbol: typeof tokenInfo?.sym === 'string' ? tokenInfo.sym.trim() : '',
    mintLimit: (tokenInfo ? parseMintLimitPerLock(tokenInfo) : null) ?? 1000,
  }
  deployMetaCache.set(originId, meta)
  return meta
}

async function fetchMintedSupply(originId: string, options?: { refresh?: boolean }) {
  const [deployMeta, supply] = await Promise.all([
    resolveDeployMeta(originId, options),
    fetchSupplyBreakdownFromOverlay(originId),
  ])

  const { totalTokens, mintLimit } = deployMeta

  // Prefer payee holdings for "minted". `total - minterRemaining` overstates minted when the
  // parallel mint tree has gaps (spent parents / missing tips) on the overlay — locally that
  // showed ~1.3B minted while wallet transfers only summed to ~114k.
  const treeMinted = Math.max(totalTokens - supply.remainingFromMinters, 0)
  const mintedTokens = supply.mintedFromPayees > 0 ? supply.mintedFromPayees : treeMinted
  const remainingTokens = Math.max(totalTokens - mintedTokens, 0)

  const rawSym = deployMeta.symbol || supply.symbol
  const symbol = rawSym.startsWith('$') ? rawSym.slice(1).trim() : rawSym

  return {
    symbol,
    mintLimit,
    totalTokens,
    remainingTokens,
    mintedTokens,
    mintedPercentage: totalTokens > 0 ? Number(((mintedTokens / totalTokens) * 100).toFixed(4)) : 0,
  }
}

const getCachedNetworkStatsByVersion = unstable_cache(
  async (originId: string, version: string) => {
    void version
    return fetchMintedSupply(originId)
  },
  ['vzn-network-stats-version'],
  {
    revalidate: VERSIONED_REVALIDATE_SECONDS,
    tags: [NETWORK_STATS_CACHE_TAG],
  }
)

const getCachedNetworkStatsLatest = unstable_cache(
  async (originId: string, locksEpoch: number) => {
    void locksEpoch
    return fetchMintedSupply(originId)
  },
  ['vzn-network-stats-latest'],
  {
    revalidate: UNVERSIONED_REVALIDATE_SECONDS,
    tags: [NETWORK_STATS_CACHE_TAG],
  }
)

function normalizeVersionParam(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? ''
  if (!trimmed || !VERSION_OUTPOINT_RE.test(trimmed)) return null
  return trimmed.replace('_', '.').toLowerCase()
}

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const shouldRefresh = searchParams.get('refresh') === '1'
  const version = normalizeVersionParam(searchParams.get('v'))
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()

  if (!originId) {
    return NextResponse.json(
      {
        error: 'Token ID not configured',
        mintedTokens: 0,
        mintedPercentage: 0,
        mintLimit: 1000,
      },
      { status: 500 }
    )
  }

  try {
    if (shouldRefresh) {
      const now = Date.now()
      if (now - lastRefreshRevalidateAt >= REFRESH_REVALIDATE_COOLDOWN_MS) {
        lastRefreshRevalidateAt = now
        revalidateTag(NETWORK_STATS_CACHE_TAG, { expire: 0 })
      }

      const mintedSupply = await fetchMintedSupply(originId, { refresh: true })
      return NextResponse.json(mintedSupply, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        },
      })
    }

    if (version) {
      const mintedSupply = await getCachedNetworkStatsByVersion(originId, version)
      return NextResponse.json(mintedSupply, {
        headers: {
          'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        },
      })
    }

    const mintedSupply = await getCachedNetworkStatsLatest(
      originId,
      getOverlayCacheEpoch('locks')
    )
    return NextResponse.json(mintedSupply, {
      headers: {
        'Cache-Control': 'no-store',
      },
    })
  } catch (error) {
    console.error('Error fetching network stats:', error)

    return NextResponse.json(
      {
        error: 'Failed to fetch network stats',
        mintedTokens: 0,
        mintedPercentage: 0,
        mintLimit: 1000,
      },
      { status: 500 }
    )
  }
}