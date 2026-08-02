import { Inscription } from '@1sat/templates'
import { Transaction, Utils } from '@bsv/sdk'

import { isBsv21MinterPoolOp } from '@/app/lib/bsv21-minter-pool'
import { loadMinterTree } from '@/app/lib/overlay/bsv21-minter-tree'
import {
  getCachedMinterTree,
  saveCachedMinterTree,
} from '@/app/lib/overlay/minter-tree-cache'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'
import type { MintTreeResponse, MinterOutput } from '@/app/tree/types'

const WOC_TX_HEX = 'https://api.whatsonchain.com/v1/bsv/main/tx'
const BITAILS_TX = 'https://api.bitails.io/download/tx'

type ChildMinter = {
  outputIndex: number
  amount: string
}

async function fetchRawTxHex(txid: string): Promise<string | null> {
  try {
    const bitails = await fetch(`${BITAILS_TX}/${txid}`, { cache: 'no-store' })
    if (bitails.ok) {
      const bytes = new Uint8Array(await bitails.arrayBuffer())
      if (bytes.length > 60 && bytes[0] !== 0x7b) {
        return Buffer.from(bytes).toString('hex')
      }
    }
  } catch {
    // try WOC
  }

  try {
    const response = await fetchWhatsOnChain(`${WOC_TX_HEX}/${txid}/hex`)
    if (!response.ok) return null
    const hex = (await response.text()).trim().replace(/^"|"$/g, '')
    return /^[0-9a-fA-F]+$/.test(hex) && hex.length > 20 ? hex : null
  } catch {
    return null
  }
}

function decodeMinterPoolChildren(
  mintTxid: string,
  hex: string,
  originId: string
): { parentOutputId: string; children: ChildMinter[] } | null {
  const tx = Transaction.fromHex(hex.trim())
  const input0 = tx.inputs[0]
  if (!input0?.sourceTXID) return null

  const parentTxid =
    typeof input0.sourceTXID === 'string'
      ? input0.sourceTXID.toLowerCase()
      : Utils.toHex(input0.sourceTXID as number[]).toLowerCase()
  const parentVout = input0.sourceOutputIndex
  if (!Number.isInteger(parentVout) || parentVout < 0) return null

  const children: ChildMinter[] = []
  for (let i = 0; i < Math.min(tx.outputs.length, 2); i += 1) {
    const output = tx.outputs[i]
    if (!output?.lockingScript) continue
    let decoded
    try {
      decoded = Inscription.decode(output.lockingScript)
    } catch {
      continue
    }
    const type = decoded?.file?.type?.trim().toLowerCase()
    if (type !== 'application/bsv-20') continue
    const content = decoded?.file?.content
    if (!content || content.length === 0) continue

    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(
        new TextDecoder().decode(
          content instanceof Uint8Array ? content : new Uint8Array(content)
        )
      ) as Record<string, unknown>
    } catch {
      continue
    }

    const op = typeof parsed.op === 'string' ? parsed.op : undefined
    const id = typeof parsed.id === 'string' ? parsed.id : undefined
    const amt = typeof parsed.amt === 'string' ? parsed.amt : undefined
    const address =
      typeof parsed.address === 'string' ? parsed.address : undefined

    if (
      !isBsv21MinterPoolOp(op) ||
      id !== originId ||
      address ||
      !amt ||
      !/^[0-9]+$/.test(amt)
    ) {
      continue
    }

    children.push({ outputIndex: i, amount: amt })
  }

  // Even a terminal mint (no successor supply) should mark the parent spent.
  return {
    parentOutputId: `${parentTxid}_${parentVout}`,
    children,
  }
}

function recomputeStats(tree: MintTreeResponse): MintTreeResponse['stats'] {
  const liveOutputCount = tree.outputs.filter((o) => o.status === 'live').length
  const mintTransactionCount = tree.transactions.filter(
    (t) => t.kind === 'mint'
  ).length
  const maxDepth = tree.outputs.reduce(
    (maximum, output) => Math.max(maximum, output.depth),
    0
  )
  return {
    outputCount: tree.outputs.length,
    transactionCount: tree.transactions.length,
    liveOutputCount,
    spentOutputCount: tree.outputs.length - liveOutputCount,
    likedBranchCount: mintTransactionCount,
    maxDepth,
  }
}

/**
 * Patch the cached fractal tree with one LockLikeMint spend.
 * Avoids a full overlay history rebuild for realtime branch updates.
 */
export async function appendMintToCachedTree(options: {
  originId: string
  mintTxid: string
  /** Optional override; defaults to mint input 0 outpoint. */
  parentOutputId?: string | null
}): Promise<MintTreeResponse> {
  const originId = options.originId.trim()
  const mintTxid = options.mintTxid.trim().toLowerCase()
  if (!originId || !/^[0-9a-f]{64}$/.test(mintTxid)) {
    throw new Error('originId and mintTxid are required')
  }

  let tree = await getCachedMinterTree(originId)
  if (!tree) {
    tree = await loadMinterTree(originId)
    await saveCachedMinterTree({ ...tree, likesByBranchId: {} })
  }

  if (tree.transactions.some((tx) => tx.txid.toLowerCase() === mintTxid)) {
    return tree
  }

  const hex = await fetchRawTxHex(mintTxid)
  if (!hex) {
    throw new Error(`Could not fetch mint rawtx ${mintTxid}`)
  }

  const decoded = decodeMinterPoolChildren(mintTxid, hex, originId)
  if (!decoded) {
    throw new Error(`Mint ${mintTxid} has no usable minter parent/children`)
  }

  const parentOutputId = (
    options.parentOutputId?.trim() || decoded.parentOutputId
  ).toLowerCase()

  const parent = tree.outputs.find(
    (output) => output.id.toLowerCase() === parentOutputId
  )
  if (!parent) {
    // Cache is behind history — rebuild once so the parent exists.
    tree = await loadMinterTree(originId)
    await saveCachedMinterTree({ ...tree, likesByBranchId: {} })
    if (tree.transactions.some((tx) => tx.txid.toLowerCase() === mintTxid)) {
      return tree
    }
  }

  const parentIndex = tree.outputs.findIndex(
    (output) => output.id.toLowerCase() === parentOutputId
  )
  if (parentIndex < 0) {
    throw new Error(`Parent branch ${parentOutputId} not found in tree`)
  }

  const parentOutput = tree.outputs[parentIndex]!
  const childIds = decoded.children.map(
    (child) => `${mintTxid}_${child.outputIndex}`
  )

  const nextOutputs: MinterOutput[] = tree.outputs.map((output, index) => {
    if (index !== parentIndex) return output
    return {
      ...output,
      status: 'spent',
      spendTxid: mintTxid,
      childIds,
    }
  })

  for (const child of decoded.children) {
    const id = `${mintTxid}_${child.outputIndex}`
    if (nextOutputs.some((output) => output.id === id)) continue
    nextOutputs.push({
      id,
      txid: mintTxid,
      outputIndex: child.outputIndex,
      amount: child.amount,
      depth: parentOutput.depth + 1,
      status: 'live',
      spendTxid: null,
      parentId: parentOutput.id,
      childIds: [],
    })
  }

  const nextTree: MintTreeResponse = {
    ...tree,
    outputs: nextOutputs,
    transactions: [
      ...tree.transactions,
      {
        txid: mintTxid,
        kind: 'mint',
        depth: parentOutput.depth + 1,
        parentOutputId: parentOutput.id,
        childOutputIds: childIds,
      },
    ],
    likesByBranchId: {},
    stats: tree.stats,
  }
  nextTree.stats = recomputeStats(nextTree)

  await saveCachedMinterTree(nextTree)
  return nextTree
}
