import { Transaction, Utils } from '@bsv/sdk'

import { unpublishedAuthors, type BapAuthor } from '@/app/lib/bap/identity'
import { resolveBsocialAuthorsByAddress } from '@/app/lib/overlay/bsocial-identity'
import { loadMinterTree, mintSpendTxidsFromTree } from '@/app/lib/overlay/bsv21-minter-tree'
import {
  enrichLlm21MintFromTx,
  pkhHexToAddress,
  toLlm21MintSummary,
} from '@/app/lib/overlay/llm21-mint'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const DECODE_CONCURRENCY = 8
/** Feed pages mount one PostActions per post; share one tree walk across that burst. */
const SNAPSHOT_TTL_MS = 5_000

/** Qualifies for the $VZN reward column on the leaderboard. */
const VZN_MIN_BLOCKS = 700
const VZN_MIN_SATS = 10_000_000
const VZN_PER_QUALIFYING_LOCK = 1000

export type OverlayLockLike = {
  txid: string
  post_txid: string
  app: string | null
  sats_amount: number
  block_height: number
  unlock_height: number
  blocks_locked: number
  /** Address the mint's $VZN reward pays: the locker's BAP root address. */
  locker_address: string
  /** Address that can unlock the sats (wallet payment key). */
  lock_address: string | null
}

export type OverlayLockLikeWithLocker = OverlayLockLike & {
  liker_profile: BapAuthor | null
}

export type LockLeaderboardEntry = {
  locker_address: string
  bap_id: string | null
  username: string | null
  avatar_url: string | null
  totalLockedSats: number
  activeLocksCount: number
  mockVZN: number
}

type Snapshot = { at: number; likes: OverlayLockLike[] }

const globalStore = globalThis as typeof globalThis & {
  __vznLockLikeDecodes?: Map<string, OverlayLockLike | null>
  __vznLockLikeSnapshot?: { originId: string; promise: Promise<Snapshot> }
}
const decodes = (globalStore.__vznLockLikeDecodes ??= new Map())

function originId(): string {
  const value = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID?.trim()
  if (!value) throw new Error('NEXT_PUBLIC_LLM21_ORIGIN_ID is not configured')
  return value
}

/** `null` = the tx is a mint but not a lock-like; throws on fetch failure so it is retried. */
async function decodeMint(origin: string, txid: string): Promise<OverlayLockLike | null> {
  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bsv21/${origin}/tx/${txid}?beef=true`
  const response = await fetch(url, {
    headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`Overlay tx ${txid} lookup failed (${response.status})`)
  }
  const body = (await response.json()) as { beef?: string }
  if (!body.beef) throw new Error(`Overlay tx ${txid} has no BEEF`)

  const tx = Transaction.fromBEEF(Utils.toArray(body.beef, 'base64'))
  const summary = toLlm21MintSummary(enrichLlm21MintFromTx(tx))
  if (!summary) return null

  const lockAddress = summary.lockPkh ? pkhHexToAddress(summary.lockPkh) : null
  const lockerAddress = (summary.rewardPkh ? pkhHexToAddress(summary.rewardPkh) : null) ?? lockAddress
  if (!lockerAddress) return null

  return {
    txid: summary.txid,
    post_txid: summary.postTxid,
    app: summary.appName,
    sats_amount: summary.lockSatoshis,
    block_height: summary.blockHeight,
    unlock_height: summary.unlockHeight,
    blocks_locked: Math.max(summary.unlockHeight - summary.blockHeight, 0),
    locker_address: lockerAddress,
    lock_address: lockAddress,
  }
}

async function fetchIndexedLockLikes(
  origin: string,
  postTxids?: string[]
): Promise<OverlayLockLike[] | null> {
  const stackUrl = getOneSatStackUrl()
  const base = `${stackUrl}/1sat/bsv21/${encodeURIComponent(origin)}/lock-likes`
  const url =
    postTxids && postTxids.length > 0
      ? `${base}?post=${encodeURIComponent(postTxids.join(','))}`
      : base
  const response = await fetch(url, {
    headers: overlayUpstreamHeaders(stackUrl, { Accept: 'application/json' }),
    cache: 'no-store',
  })
  if (response.status === 404 || response.status === 405) return null
  if (!response.ok) {
    throw new Error(`Overlay lock-likes lookup failed (${response.status})`)
  }
  const rows = (await response.json()) as unknown
  if (!Array.isArray(rows)) return null
  return rows as OverlayLockLike[]
}

async function buildSnapshot(origin: string): Promise<Snapshot> {
  try {
    const indexed = await fetchIndexedLockLikes(origin)
    if (indexed !== null) {
      return { at: Date.now(), likes: indexed }
    }
  } catch (error) {
    console.warn('[lock-likes] indexed endpoint failed, falling back to BEEF walk', error)
  }

  const tree = await loadMinterTree(origin)
  const txids = mintSpendTxidsFromTree(tree)
  const pending = txids.filter((txid) => !decodes.has(txid))

  for (let i = 0; i < pending.length; i += DECODE_CONCURRENCY) {
    await Promise.all(
      pending.slice(i, i + DECODE_CONCURRENCY).map(async (txid) => {
        try {
          decodes.set(txid, await decodeMint(origin, txid))
        } catch (error) {
          console.warn('[lock-likes] decode failed', txid, error)
        }
      })
    )
  }

  const likes = txids
    .map((txid) => decodes.get(txid))
    .filter((like): like is OverlayLockLike => Boolean(like))
  return { at: Date.now(), likes }
}

/** Every lock-like mint the bsv21 overlay has for the token, newest decode cached forever. */
export async function loadOverlayLockLikes(options?: { refresh?: boolean }): Promise<OverlayLockLike[]> {
  const origin = originId()
  if (!options?.refresh) {
    const current = globalStore.__vznLockLikeSnapshot
    if (current && current.originId === origin) {
      const snapshot = await current.promise.catch(() => null)
      if (snapshot && Date.now() - snapshot.at < SNAPSHOT_TTL_MS) return snapshot.likes
    }
  }
  const promise = buildSnapshot(origin)
  globalStore.__vznLockLikeSnapshot = { originId: origin, promise }
  return (await promise).likes
}

/** Attach the locker's BAP identity by reward address, then lock address. */
export async function withLockers(likes: OverlayLockLike[]): Promise<OverlayLockLikeWithLocker[]> {
  const addresses = likes.flatMap((like) =>
    like.lock_address ? [like.locker_address, like.lock_address] : [like.locker_address]
  )
  const authors = await resolveBsocialAuthorsByAddress(addresses).catch((error) => {
    console.warn('[lock-likes] bsocial identity lookup failed', error)
    return new Map<string, BapAuthor>()
  })
  const missingRewardAddresses = [
    ...new Set(
      likes
        .filter(
          (like) =>
            !authors.get(like.locker_address) &&
            !(like.lock_address && authors.get(like.lock_address))
        )
        .map((like) => like.locker_address)
    ),
  ]
  // The reward pays the identity-0 address. Hashing that is the unpublished BAP id.
  const derived = await unpublishedAuthors(missingRewardAddresses).catch((error) => {
    console.warn('[lock-likes] unpublished BAP id derivation failed', error)
    return new Map<string, BapAuthor>()
  })
  return likes.map((like) => ({
    ...like,
    liker_profile:
      authors.get(like.locker_address) ??
      (like.lock_address ? authors.get(like.lock_address) : undefined) ??
      derived.get(like.locker_address) ??
      null,
  }))
}

export async function loadLockLikesForPosts(
  postTxids: string[],
  options?: { refresh?: boolean }
): Promise<Record<string, OverlayLockLikeWithLocker[]>> {
  const wanted = new Set(postTxids.map((txid) => txid.trim().toLowerCase()).filter(Boolean))
  let likes: OverlayLockLike[] | null = null
  if (options?.refresh && wanted.size > 0) {
    try {
      likes = await fetchIndexedLockLikes(originId(), [...wanted])
    } catch {
      likes = null
    }
  }
  if (likes === null) {
    likes = (await loadOverlayLockLikes(options)).filter((like) => wanted.has(like.post_txid))
  }
  const grouped: Record<string, OverlayLockLikeWithLocker[]> = {}
  for (const txid of wanted) grouped[txid] = []
  for (const like of await withLockers(likes)) grouped[like.post_txid].push(like)
  return grouped
}

/** Lockers ranked by sats still locked at `tipHeight` (a lock cannot be spent before it unlocks). */
export async function loadLockLeaderboard(tipHeight: number): Promise<{
  entries: LockLeaderboardEntry[]
  totalSatsLocked: number
}> {
  const active = (await loadOverlayLockLikes()).filter((like) => like.unlock_height > tipHeight)
  const byLocker = new Map<string, LockLeaderboardEntry>()
  let totalSatsLocked = 0

  for (const like of await withLockers(active)) {
    totalSatsLocked += like.sats_amount
    const key = like.liker_profile?.bap_id ?? like.locker_address
    const entry =
      byLocker.get(key) ??
      ({
        locker_address: like.locker_address,
        bap_id: like.liker_profile?.bap_id ?? null,
        username: like.liker_profile?.username ?? null,
        avatar_url: like.liker_profile?.avatar_url ?? null,
        totalLockedSats: 0,
        activeLocksCount: 0,
        mockVZN: 0,
      } satisfies LockLeaderboardEntry)
    entry.totalLockedSats += like.sats_amount
    entry.activeLocksCount += 1
    if (like.blocks_locked >= VZN_MIN_BLOCKS && like.sats_amount >= VZN_MIN_SATS) {
      entry.mockVZN += VZN_PER_QUALIFYING_LOCK
    }
    byLocker.set(key, entry)
  }

  const entries = [...byLocker.values()].sort((a, b) => b.totalLockedSats - a.totalLockedSats)
  return { entries, totalSatsLocked }
}
