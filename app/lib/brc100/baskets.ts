'use client'

import type { WalletOutput } from '@bsv/sdk'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import { BRC100_FUNDING_BASKET } from '@/app/lib/brc100/constants'

export type Brc100BasketListing = {
  basket: string
  totalOutputs: number
  outputs: WalletOutput[]
  satoshis: number
  spendableOutputs: WalletOutput[]
  spendableSatoshis: number
}

/**
 * List tracked outputs in an app basket (prompts for permission if needed).
 */
export async function listBrc100BasketOutputs(
  basket: string = BRC100_FUNDING_BASKET
): Promise<Brc100BasketListing> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const outputs: WalletOutput[] = []
  let offset = 0
  let reportedTotal = Number.POSITIVE_INFINITY

  while (offset < reportedTotal) {
    const listed = await wallet.listOutputs({
      basket,
      limit: 1000,
      offset,
      includeCustomInstructions: true,
      includeTags: true,
      includeLabels: true,
      seekPermission: true,
    })
    reportedTotal = Number(listed.totalOutputs) || 0
    const batch = listed.outputs ?? []
    if (batch.length === 0) break
    outputs.push(...batch)
    offset += batch.length
    if (offset >= 100000) break
  }

  const satoshis = outputs.reduce((sum, output) => sum + (output.satoshis ?? 0), 0)
  const spendableOutputs = outputs.filter((output) => output.spendable !== false)
  const spendableSatoshis = spendableOutputs.reduce(
    (sum, output) => sum + (output.satoshis ?? 0),
    0
  )

  return {
    basket,
    totalOutputs: reportedTotal || outputs.length,
    outputs,
    satoshis,
    spendableOutputs,
    spendableSatoshis,
  }
}

export function parseOutpoint(outpoint: string): { txid: string; vout: number } | null {
  const [txid, voutRaw] = outpoint.split('.')
  const vout = Number(voutRaw)
  if (!txid || !Number.isInteger(vout) || vout < 0) return null
  return { txid, vout }
}
