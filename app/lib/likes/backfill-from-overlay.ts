import { getOrCreateProfileByOwnerAddress } from '@/app/lib/ensure-profile'
import { fetchOverlayPostsByTxids } from '@/app/lib/overlay/bsocial'
import {
  discoverLlm21MintOutputs,
  pkhHexToAddress,
  toLlm21MintSummary,
  type Llm21MintSummary,
} from '@/app/lib/overlay/llm21-mint'
import { mirrorOverlayPosts } from '@/app/lib/overlay/mirror-post'
import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'
import { createServiceRoleClient } from '@/utils/supabase/server'

const WOC_CHAIN_INFO = 'https://api.whatsonchain.com/v1/bsv/main/chain/info'
const WOC_MAIN = 'https://api.whatsonchain.com/v1/bsv/main'
const DEFAULT_PAGE_LIMIT = 50
const DEFAULT_MAX_PAGES = 20
const POST_TXID_CHUNK = 40

export type BackfillSkipReason =
  | 'decode'
  | 'no_post_txid'
  | 'app_mismatch'
  | 'already_unlocked'
  | 'spent'
  | 'spend_unknown'
  | 'post_missing'
  | 'no_locker_address'
  | 'profile_failed'
  | 'like_upsert_failed'

export type BackfillSkip = {
  txid?: string
  postTxid?: string
  reason: BackfillSkipReason
  detail?: string
}

export type BackfillFromOverlayResult = {
  tipHeight: number
  source: 'lookup' | 'tree'
  scanned: number
  active: number
  postsMirrored: number
  profilesCreated: number
  likesUpserted: number
  dryRun: boolean
  skipped: BackfillSkip[]
}

export type BackfillFromOverlayOptions = {
  limit?: number
  maxPages?: number
  dryRun?: boolean
  /** Override tip height (tests). */
  tipHeight?: number
}

async function fetchTipHeight(): Promise<number> {
  const response = await fetchWhatsOnChain(WOC_CHAIN_INFO)
  if (!response.ok) {
    throw new Error(`Failed to fetch tip height (WOC ${response.status})`)
  }
  const data = (await response.json()) as { blocks?: number }
  const height = typeof data.blocks === 'number' ? data.blocks : 0
  if (height <= 0) {
    throw new Error('Invalid tip height from WhatsOnChain')
  }
  return height
}

async function isLockOutpointUnspent(
  txid: string,
  vout: number
): Promise<'unspent' | 'spent' | 'unknown'> {
  try {
    const response = await fetchWhatsOnChain(
      `${WOC_MAIN}/tx/${txid}/${vout}/confirmed/spent`
    )
    if (response.status === 404) return 'unspent'
    if (!response.ok) return 'unknown'
    const data = (await response.json()) as { txid?: string }
    if (typeof data.txid === 'string' && /^[0-9a-f]{64}$/i.test(data.txid)) {
      return 'spent'
    }
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

function resolveLockerAddress(mint: Llm21MintSummary): string | null {
  if (mint.rewardPkh) {
    const fromReward = pkhHexToAddress(mint.rewardPkh)
    if (fromReward) return fromReward
  }
  if (mint.lockPkh) {
    return pkhHexToAddress(mint.lockPkh)
  }
  return null
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

/**
 * Rebuild `posts` + active `likes` from LLM21 overlay lookup so TOP feed works
 * after a profiles/likes wipe.
 */
export async function backfillLikesFromOverlay(
  options: BackfillFromOverlayOptions = {}
): Promise<BackfillFromOverlayResult> {
  const pageLimit = Math.min(
    Math.max(options.limit ?? DEFAULT_PAGE_LIMIT, 1),
    100
  )
  const maxPages = Math.min(
    Math.max(options.maxPages ?? DEFAULT_MAX_PAGES, 1),
    200
  )
  const dryRun = Boolean(options.dryRun)
  const appName = (process.env.NEXT_PUBLIC_APP_NAME || 'VZN.gold').trim()
  const contractId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim() || null

  const tipHeight = options.tipHeight ?? (await fetchTipHeight())
  const skipped: BackfillSkip[] = []
  const candidates: Llm21MintSummary[] = []

  const discovered = await discoverLlm21MintOutputs({
    limit: pageLimit,
    maxPages,
  })
  const scanned = discovered.scanned

  for (const output of discovered.outputs) {
    if (output.decodeError) {
      skipped.push({
        txid: output.mint?.txid,
        reason: 'decode',
        detail: output.decodeError,
      })
      continue
    }
    const mint = toLlm21MintSummary(output)
    if (!mint) {
      skipped.push({
        txid: output.mint?.txid,
        reason: output.mint?.postTxid ? 'decode' : 'no_post_txid',
      })
      continue
    }
    if (mint.appName && appName && mint.appName !== appName) {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'app_mismatch',
        detail: mint.appName,
      })
      continue
    }
    if (mint.unlockHeight <= tipHeight) {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'already_unlocked',
        detail: String(mint.unlockHeight),
      })
      continue
    }

    const spendState = await isLockOutpointUnspent(
      mint.txid,
      mint.lockOutputIndex
    )
    if (spendState === 'spent') {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'spent',
      })
      continue
    }
    if (spendState === 'unknown') {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'spend_unknown',
      })
      continue
    }

    candidates.push(mint)
  }

  // Deduplicate by mint txid (lookup may return multiple outputs per mint).
  const byTxid = new Map<string, Llm21MintSummary>()
  for (const mint of candidates) {
    if (!byTxid.has(mint.txid)) byTxid.set(mint.txid, mint)
  }
  const activeMints = [...byTxid.values()]

  const uniquePostTxids = [...new Set(activeMints.map((m) => m.postTxid))]
  let postsMirrored = 0
  const mirroredPostTxids = new Set<string>()

  if (!dryRun) {
    for (const chunk of chunkArray(uniquePostTxids, POST_TXID_CHUNK)) {
      const overlayPosts = await fetchOverlayPostsByTxids(chunk)
      if (overlayPosts.length === 0) continue
      const mirrored = await mirrorOverlayPosts(overlayPosts)
      postsMirrored += mirrored.length
      for (const entry of mirrored) {
        mirroredPostTxids.add(entry.post.txid.toLowerCase())
      }
    }
  } else {
    for (const chunk of chunkArray(uniquePostTxids, POST_TXID_CHUNK)) {
      const overlayPosts = await fetchOverlayPostsByTxids(chunk)
      postsMirrored += overlayPosts.length
      for (const post of overlayPosts) {
        mirroredPostTxids.add(post.txid.toLowerCase())
      }
    }
  }

  // Also count posts that already exist in Supabase even if overlay by-txids missed them.
  const supabase = createServiceRoleClient()
  if (uniquePostTxids.length > 0) {
    const { data: existingPosts } = await supabase
      .from('posts')
      .select('txid')
      .in('txid', uniquePostTxids)
    for (const row of existingPosts ?? []) {
      if (typeof row.txid === 'string') {
        mirroredPostTxids.add(row.txid.toLowerCase())
      }
    }
  }

  let profilesCreated = 0
  let likesUpserted = 0
  const addressToUserId = new Map<string, string>()

  for (const mint of activeMints) {
    if (!mirroredPostTxids.has(mint.postTxid)) {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'post_missing',
      })
      continue
    }

    const lockerAddress = resolveLockerAddress(mint)
    if (!lockerAddress) {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'no_locker_address',
      })
      continue
    }

    let userId = addressToUserId.get(lockerAddress)
    if (!userId) {
      if (dryRun) {
        // Count as would-create when no cached profile for this address.
        const { data: existing } = await supabase
          .from('profiles')
          .select('user_id')
          .eq('owner_address', lockerAddress)
          .maybeSingle()
        const existingUserId =
          typeof existing?.user_id === 'string' ? existing.user_id : null
        if (existingUserId) {
          userId = existingUserId
          addressToUserId.set(lockerAddress, existingUserId)
        } else {
          profilesCreated += 1
          userId = 'dry-run'
          addressToUserId.set(lockerAddress, 'dry-run')
        }
      } else {
        try {
          const before = await supabase
            .from('profiles')
            .select('user_id')
            .eq('owner_address', lockerAddress)
            .maybeSingle()
          const profile = await getOrCreateProfileByOwnerAddress(supabase, {
            ownerAddress: lockerAddress,
            paymentAddress: mint.lockPkh
              ? pkhHexToAddress(mint.lockPkh)
              : null,
          })
          userId = profile.user_id
          addressToUserId.set(lockerAddress, userId)
          if (!before.data?.user_id) {
            profilesCreated += 1
          }
        } catch (error) {
          skipped.push({
            txid: mint.txid,
            postTxid: mint.postTxid,
            reason: 'profile_failed',
            detail: error instanceof Error ? error.message : String(error),
          })
          continue
        }
      }
    }

    if (dryRun) {
      likesUpserted += 1
      continue
    }

    const blocksLocked = Math.max(1, mint.unlockHeight - mint.blockHeight)
    const payload: Record<string, unknown> = {
      txid: mint.txid,
      post_txid: mint.postTxid,
      user_id: userId,
      sats_amount: mint.lockSatoshis,
      blocks_locked: blocksLocked,
      block_height: mint.blockHeight,
      unlock_height: mint.unlockHeight,
      contract_id: contractId,
      is_spent: false,
      spent_txid: null,
    }
    if (mint.contractInputTxid && mint.contractInputVout !== null) {
      payload.contract_input_txid = mint.contractInputTxid
      payload.contract_input_vout = mint.contractInputVout
    }

    const { error } = await supabase.from('likes').upsert(payload, {
      onConflict: 'txid',
    })

    if (error) {
      skipped.push({
        txid: mint.txid,
        postTxid: mint.postTxid,
        reason: 'like_upsert_failed',
        detail: error.message,
      })
      continue
    }
    likesUpserted += 1
  }

  return {
    tipHeight,
    source: discovered.source,
    scanned,
    active: activeMints.length,
    postsMirrored,
    profilesCreated,
    likesUpserted,
    dryRun,
    skipped,
  }
}
