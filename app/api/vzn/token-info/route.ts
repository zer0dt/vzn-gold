import { Beef, Transaction } from '@bsv/sdk'
import { NextResponse } from 'next/server'

import {
  getLatestContractTipCandidates,
  getRawTransactionHexForTxid,
  prefetchOverlayBsv21ParentBeefBase64,
} from '@/app/lib/beef-cache'
import { decodeBrc162, isBrc162Script } from '@/app/lib/brc162'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'
import { parseFeeOutputSatoshis } from '@/app/lib/mint-funding'
import brc162Artifact from '@/artifacts/LockLikeMintBRC162Parallel.json'
import bsv21Artifact from '@/artifacts/LockLikeMintBSV21Parallel.json'
import { LockLikeMintBRC162Parallel } from '@/src/contracts/LockLikeMintBRC162Parallel'
import { LockLikeMintBSV21Parallel } from '@/src/contracts/LockLikeMintBSV21Parallel'
import type { TokenMeta } from '@/types'

const IMMUTABLE_TOKEN_INFO_REVALIDATE_SECONDS = 60 * 60 * 24 * 365

type Bsv21Data = {
  amt?: string
  sym?: string
}

type ContractConfig = {
  sats: number
  blocks: number
  serviceFeeSats?: number
  lim?: string
  lastHeight?: string
}

type GorillaBsv20IdResponse = {
  txid?: string
  vout?: number
  amt?: string
  sym?: string
  data?: {
    insc?: {
      json?: Record<string, unknown>
    }
  }
}

async function fetchTokenInfo(originId: string): Promise<GorillaBsv20IdResponse | null> {
  try {
    const url = `https://ordinals.gorillapool.io/api/bsv20/id/${originId}`
    const res = await fetch(url, {
      next: { revalidate: IMMUTABLE_TOKEN_INFO_REVALIDATE_SECONDS },
    })
    if (!res.ok) return null
    return (await res.json()) as GorillaBsv20IdResponse
  } catch {
    return null
  }
}

function parseNumericField(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return undefined
}

function parseStringField(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function extractContractConfig(tokenMeta: TokenMeta): ContractConfig | null {
  const sats = parseNumericField(tokenMeta.sats)
  const blocks = parseNumericField(tokenMeta.blocks)
  if (sats === undefined || blocks === undefined) {
    return null
  }

  return {
    sats,
    blocks,
    lim: parseStringField(tokenMeta.lim),
    lastHeight: parseStringField(tokenMeta.contractStart),
  }
}

async function fetchLatestContractTipCandidates(
  originId: string
): Promise<Array<{ txid: string; outputIndex: number }>> {
  try {
    return await getLatestContractTipCandidates(originId, 10)
  } catch {
    return []
  }
}

let brc162ArtifactLoaded = false
let bsv21ArtifactLoaded = false

type MinterContractState = {
  config: ContractConfig
  remainingAmt: string
  totalRaw?: string
  sym?: string
  isBrc162: boolean
}

async function loadTransactionForOverlayTip(
  originId: string,
  txid: string
): Promise<Transaction | null> {
  // Prefer the overlay's own BEEF first: unconfirmed or freshly-admitted tips
  // exist on the overlay before WhatsOnChain / Bitails index them.
  try {
    const { beefBase64 } = await prefetchOverlayBsv21ParentBeefBase64({ originId, txid })
    if (beefBase64) {
      const beef = Beef.fromBinary(Array.from(Buffer.from(beefBase64, 'base64')))
      const tx = beef.findTxid(txid)?.tx
      if (tx) {
        return tx
      }
    }
  } catch {
    // Fall through to rawtx lookup.
  }

  try {
    return Transaction.fromHex(await getRawTransactionHexForTxid(txid))
  } catch {
    return null
  }
}

/**
 * Decodes live mint terms (lock sats, lock blocks, reward limit, and per-mint
 * service fee output) directly from the deployed minter contract UTXO.
 */
async function readMinterContractState(
  originId: string,
  originTxid: string,
  tip: { txid: string; outputIndex: number }
): Promise<MinterContractState | null> {
  const tipTx = await loadTransactionForOverlayTip(originId, tip.txid)
  if (!tipTx) return null
  const output = tipTx.outputs[tip.outputIndex]
  const script = output?.lockingScript.toHex() ?? ''
  if (!script) return null

  const utxo = {
    txId: tip.txid,
    outputIndex: tip.outputIndex,
    script,
    satoshis: Number(output.satoshis ?? 0),
  }

  if (isBrc162Script(script)) {
    if (!brc162ArtifactLoaded) {
      LockLikeMintBRC162Parallel.loadArtifact(brc162Artifact as never)
      brc162ArtifactLoaded = true
    }
    const minter = LockLikeMintBRC162Parallel.fromMinterUtxo(utxo)

    let totalRaw: string | undefined
    let sym: string | undefined
    try {
      const stackUrl = getOneSatStackUrl()
      const deployRes = await fetch(
        `${stackUrl}/1sat/bsv21/${encodeURIComponent(originId)}/outputs/${encodeURIComponent(originId)}`,
        {
          headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
          cache: 'no-store',
        }
      )
      if (deployRes.ok) {
        const deployRow = (await deployRes.json()) as {
          data?: { bsv21?: { amt?: string; sym?: string } }
        }
        totalRaw = deployRow?.data?.bsv21?.amt
        sym = deployRow?.data?.bsv21?.sym
      }
    } catch {
      // fall through to raw tx decode
    }
    if (!totalRaw) {
      try {
        const deployTx = Transaction.fromHex(await getRawTransactionHexForTxid(originTxid))
        const decodedDeploy = decodeBrc162(deployTx.outputs[0]?.lockingScript.toHex() ?? '')
        totalRaw = decodedDeploy?.amt
        sym = sym || decodedDeploy?.sym
      } catch {
        totalRaw = undefined
      }
    }

    return {
      config: {
        sats: Number(minter.sats),
        blocks: Number(minter.blocks),
        serviceFeeSats: parseFeeOutputSatoshis(minter.feeOutput),
        lim: minter.lim.toString(),
        lastHeight: minter.lastHeight.toString(),
      },
      remainingAmt: minter.supply.toString(),
      totalRaw,
      sym,
      isBrc162: true,
    }
  }

  if (!bsv21ArtifactLoaded) {
    LockLikeMintBSV21Parallel.loadArtifact(bsv21Artifact as never)
    bsv21ArtifactLoaded = true
  }
  const minter = LockLikeMintBSV21Parallel.fromUTXO(utxo)

  return {
    config: {
      sats: Number(minter.sats),
      blocks: Number(minter.blocks),
      serviceFeeSats: parseFeeOutputSatoshis(minter.feeOutput),
      lim: minter.lim.toString(),
      lastHeight: minter.lastHeight.toString(),
    },
    remainingAmt: minter.supply.toString(),
    isBrc162: false,
  }
}

async function fetchBsv21Data(originId: string, txid: string): Promise<Bsv21Data | null> {
  try {
    const url = `https://bsv21.1sat.app/api/1sat/bsv21/${originId}/tx/${txid}?beef=false`
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return null
    const data = await res.json()
    return data?.outputs?.[0]?.data?.bsv21 || null
  } catch {
    return null
  }
}

export async function GET() {
  try {
    const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID
    if (!originId) {
      return NextResponse.json({ error: 'ORIGIN_ID not configured' }, { status: 500 })
    }

    const originTxid = originId.includes('_') ? originId.split('_')[0] : originId

    // Fetch all data in parallel where possible.
    const [tokenInfo, contractTipCandidates] = await Promise.all([
      fetchTokenInfo(originId),
      fetchLatestContractTipCandidates(originId),
    ])

    const tokenMeta = (tokenInfo?.data?.insc?.json ?? {}) as TokenMeta
    let contractConfig = extractContractConfig(tokenMeta)

    let remainingAmt: string | undefined
    let remainingSym = tokenInfo?.sym || '$VZN'
    let latestOutpointStr = ''
    let latestOutpointTxid = ''
    let brc162Total: string | undefined

    let resolvedTip = contractTipCandidates[0] ?? null
    let minterState: MinterContractState | null = null
    for (const candidate of contractTipCandidates) {
      const decoded = await readMinterContractState(
        originId,
        originTxid.trim(),
        candidate
      ).catch((error) => {
        console.warn('vzn-token-info: minter contract decode failed', {
          txid: candidate.txid,
          error,
        })
        return null
      })
      if (decoded) {
        resolvedTip = candidate
        minterState = decoded
        break
      }
    }

    if (resolvedTip) {
      latestOutpointTxid = resolvedTip.txid
      latestOutpointStr = `${resolvedTip.txid}_${resolvedTip.outputIndex}`

      if (minterState) {
        contractConfig = {
          ...(contractConfig ?? {}),
          ...minterState.config,
        }
        remainingAmt = minterState.remainingAmt
        brc162Total = minterState.totalRaw
        if (minterState.sym && !tokenInfo?.sym) remainingSym = minterState.sym
      }
      if (!minterState?.isBrc162) {
        const bsv21Data = await fetchBsv21Data(originId, resolvedTip.txid)
        if (bsv21Data) {
          remainingAmt = bsv21Data.amt
          remainingSym = bsv21Data.sym || '$VZN'
        }
      }
    }

    const totalCandidate = tokenInfo?.amt ?? brc162Total ?? tokenMeta?.total ?? tokenMeta?.total_supply ??
      tokenMeta?.max_supply ?? tokenMeta?.max ?? tokenMeta?.supply ?? tokenMeta?.cap ?? tokenMeta?.amount ?? tokenMeta?.amt
    const totalRaw = totalCandidate ? (typeof totalCandidate === 'number' ? String(totalCandidate) : totalCandidate) : undefined

    const enrichedTokenMeta = contractConfig
      ? {
          ...tokenMeta,
          sats: contractConfig.sats,
          blocks: contractConfig.blocks,
          lim: contractConfig.lim,
          contractStart: contractConfig.lastHeight,
        }
      : tokenMeta

    return NextResponse.json({
      originId,
      originTxid: originTxid.trim(),
      latestOutpoint: latestOutpointStr,
      latestOutpointTxid: latestOutpointTxid.trim(),
      tokenMeta: enrichedTokenMeta,
      totalRaw,
      remainingAmt,
      remainingSym,
      sats: contractConfig?.sats,
      blocks: contractConfig?.blocks,
      serviceFeeSats: contractConfig?.serviceFeeSats,
      lim: contractConfig?.lim,
      contractStart: contractConfig?.lastHeight,
    })
  } catch (error) {
    console.error('Error in vzn-token-info API:', error)
    return NextResponse.json({ error: 'Failed to fetch token info' }, { status: 500 })
  }
}
