import { resolveOverlayPostAuthors } from '@/app/lib/bap/identity'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import {
  fetchOverlayPostsByTxids,
  fetchOverlayReplies,
  fetchRecentOverlayPosts,
  overlayTimestampToIso,
  resolveBlockTimes,
  resolveOverlayCreatedAt,
  resolveUnconfirmedPostHeights,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { getOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import {
  loadOverlayLockLikes,
  withLockers,
  type OverlayLockLike,
} from '@/app/lib/overlay/lock-likes'
import { SingleFlightCache, setBoundedMapEntry } from '@/app/lib/overlay/single-flight-cache'

export type PulseEventType = 'post' | 'reply' | 'mint'

export type PulseEvent = {
  id: string
  type: PulseEventType
  txid: string
  targetTxid: string | null
  timestamp: string
  blockHeight: number
  authorName: string | null
  authorAvatarUrl: string | null
  authorBapId: string | null
  authorAddress: string
  summary: string
  hasImage?: boolean
  satsAmount?: number
  blocksLocked?: number
}

export type PulseSnapshot = {
  events: PulseEvent[]
  fetchedAt: string
}

const MAX_SNIPPET_LEN = 96
const MAX_FIRST_SEEN_ENTRIES = 1_000

function cleanSnippet(raw: string | null | undefined, hasImage = false): string {
  const collapsed = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!collapsed) {
    return hasImage ? '[image]' : ''
  }
  if (collapsed.length <= MAX_SNIPPET_LEN) return collapsed
  return `${collapsed.slice(0, MAX_SNIPPET_LEN - 1).trimEnd()}…`
}

const globalPulseState = globalThis as typeof globalThis & {
  __vznPulseCache?: SingleFlightCache<PulseSnapshot>
  __vznPulseFirstSeen?: Map<string, string>
}

function getPulseCache(): SingleFlightCache<PulseSnapshot> {
  return (globalPulseState.__vznPulseCache ??= new SingleFlightCache<PulseSnapshot>({
    maxEntries: 6,
    ttlMs: 3_000,
  }))
}

function getFirstSeenIso(txid: string, fallbackIso: string): string {
  const map = (globalPulseState.__vznPulseFirstSeen ??= new Map<string, string>())
  const existing = map.get(txid)
  if (existing) return existing
  setBoundedMapEntry(map, txid, fallbackIso, MAX_FIRST_SEEN_ENTRIES)
  return fallbackIso
}

async function buildPulseSnapshot(limit: number, refresh: boolean): Promise<PulseSnapshot> {
  const nowIso = new Date().toISOString()

  const [postsResult, likesResult, tipResult] = await Promise.allSettled([
    fetchRecentOverlayPosts({
      limit,
      offset: 0,
      app: DEFAULT_APP_NAME,
    }),
    loadOverlayLockLikes({ refresh }),
    getCachedBlockHeight(),
  ])

  const rawPosts: OverlayFeedPost[] = postsResult.status === 'fulfilled' ? postsResult.value : []
  const allLikes: OverlayLockLike[] = likesResult.status === 'fulfilled' ? likesResult.value : []
  const currentTip = tipResult.status === 'fulfilled' ? tipResult.value : 0

  // `/1sat/bsocial/posts` returns top-level posts only; fetch replies for recent posts that have replyCount > 0.
  const postsWithReplies = rawPosts.filter((p) => p.replyCount > 0).slice(0, 15)
  const replyBatches = await Promise.all(
    postsWithReplies.map((parent) =>
      fetchOverlayReplies({ txid: parent.txid, limit: 10 })
        .then((items) =>
          items.map((item) => ({
            ...item,
            replyTo: item.replyTo || parent.txid,
          }))
        )
        .catch(() => [] as OverlayFeedPost[])
    )
  )
  const seenReplyTxids = new Set<string>()
  const rawReplies: OverlayFeedPost[] = []
  for (const batch of replyBatches) {
    for (const reply of batch) {
      if (!reply.txid || seenReplyTxids.has(reply.txid)) continue
      seenReplyTxids.add(reply.txid)
      rawReplies.push(reply)
    }
  }

  // Take the newest `limit` lock-like mints (mempool / height 0 first, then highest block_height).
  const recentLikes = [...allLikes]
    .sort((a, b) => {
      const aMempool = a.block_height <= 0 ? 1 : 0
      const bMempool = b.block_height <= 0 ? 1 : 0
      if (aMempool !== bMempool) return bMempool - aMempool
      return b.block_height - a.block_height
    })
    .slice(0, limit)

  // Resolve any unconfirmed (height === 0) posts, replies, AND mints against JungleBus so recently
  // mined txs get their exact block_height + block_time instead of falling back to "now".
  const unconfirmedMintStubs: OverlayFeedPost[] = recentLikes
    .filter((like) => like.block_height <= 0)
    .map((like) => ({
      txid: like.txid,
      content: '',
      hasImage: false,
      address: like.locker_address,
      app: like.app ?? DEFAULT_APP_NAME,
      height: 0,
      replyCount: 0,
    }))

  const [posts, replies, resolvedMintStubs] = await Promise.all([
    resolveUnconfirmedPostHeights(rawPosts).catch(() => rawPosts),
    rawReplies.length > 0
      ? resolveUnconfirmedPostHeights(rawReplies).catch(() => rawReplies)
      : Promise.resolve([] as OverlayFeedPost[]),
    unconfirmedMintStubs.length > 0
      ? resolveUnconfirmedPostHeights(unconfirmedMintStubs).catch(() => unconfirmedMintStubs)
      : Promise.resolve([] as OverlayFeedPost[]),
  ])

  const allBsocialItems = [...posts, ...replies]

  const resolvedMintMeta = new Map<string, { height: number; timestamp?: number }>()
  for (const stub of resolvedMintStubs) {
    if (stub.height > 0 || stub.timestamp) {
      resolvedMintMeta.set(stub.txid, { height: stub.height, timestamp: stub.timestamp })
    }
  }

  const postByTxid = new Map<string, OverlayFeedPost>()
  for (const post of posts) {
    postByTxid.set(post.txid.toLowerCase(), post)
  }

  // Hydrate snippets for referenced posts on mints/replies not already in the recent posts batch.
  const missingTargetTxids = [
    ...new Set(
      [
        ...recentLikes.map((like) => like.post_txid),
        ...posts.map((post) => post.replyTo ?? ''),
      ]
        .map((txid) => txid.trim().toLowerCase())
        .filter((txid) => txid && !postByTxid.has(txid))
    ),
  ].slice(0, 24)

  const heights = [
    ...new Set(
      [
        ...allBsocialItems.map((p) => p.height),
        ...recentLikes.map((l) => resolvedMintMeta.get(l.txid)?.height ?? l.block_height),
      ].filter((h) => h > 0)
    ),
  ]

  // Use the exact same identity resolvers as Feed (`resolveOverlayPostAuthors`) and
  // Leaderboard/Lock Terminal (`withLockers`) so every username & BAP ID matches 100%.
  const [postAuthorsMap, likesWithLockers, blockTimes, extraPosts] = await Promise.all([
    resolveOverlayPostAuthors(
      allBsocialItems.map((p) => ({ address: p.address, app: p.app }))
    ).catch(() => new Map()),
    withLockers(recentLikes),
    resolveBlockTimes(heights).catch(() => new Map<number, string>()),
    missingTargetTxids.length > 0
      ? fetchOverlayPostsByTxids(missingTargetTxids).catch(() => [] as OverlayFeedPost[])
      : Promise.resolve([] as OverlayFeedPost[]),
  ])

  for (const extra of extraPosts) {
    postByTxid.set(extra.txid.toLowerCase(), extra)
  }

  const events: PulseEvent[] = []

  for (const post of allBsocialItems) {
    const author = postAuthorsMap.get(post.address) ?? null
    const isReply = Boolean(post.replyTo)
    const fallbackIso = getFirstSeenIso(post.txid, nowIso)
    events.push({
      id: `${isReply ? 'reply' : 'post'}:${post.txid}`,
      type: isReply ? 'reply' : 'post',
      txid: post.txid,
      targetTxid: post.replyTo ?? null,
      timestamp: resolveOverlayCreatedAt(post, blockTimes, fallbackIso),
      blockHeight: post.height,
      authorName: author?.username ?? null,
      authorAvatarUrl: author?.avatar_url ?? null,
      authorBapId: author?.bap_id ?? null,
      authorAddress: post.address,
      summary: cleanSnippet(post.content, post.hasImage),
      hasImage: post.hasImage,
    })
  }

  for (const like of likesWithLockers) {
    const resolvedMeta = resolvedMintMeta.get(like.txid)
    const effectiveHeight =
      resolvedMeta && resolvedMeta.height > 0 ? resolvedMeta.height : like.block_height
    const targetPost = like.post_txid ? postByTxid.get(like.post_txid.toLowerCase()) : undefined
    const targetSnippet = targetPost
      ? cleanSnippet(targetPost.content, targetPost.hasImage)
      : like.post_txid
        ? `#${like.post_txid.slice(0, 8)}…`
        : ''
    const fallbackIso = getFirstSeenIso(like.txid, nowIso)
    const timestamp =
      overlayTimestampToIso(like.timestamp) ??
      overlayTimestampToIso(resolvedMeta?.timestamp) ??
      (effectiveHeight > 0 ? blockTimes.get(effectiveHeight + 1) ?? blockTimes.get(effectiveHeight) : null) ??
      fallbackIso

    events.push({
      id: `mint:${like.txid}`,
      type: 'mint',
      txid: like.txid,
      targetTxid: like.post_txid || null,
      timestamp,
      blockHeight: effectiveHeight,
      authorName: like.liker_profile?.username ?? null,
      authorAvatarUrl: like.liker_profile?.avatar_url ?? null,
      authorBapId: like.liker_profile?.bap_id ?? null,
      authorAddress: like.locker_address,
      summary: targetSnippet,
      satsAmount: like.sats_amount,
      blocksLocked: like.blocks_locked,
    })
  }

  // If a parent post still reports stale height === 0 in the bsocial overlay while a mint
  // targeting it is already confirmed (mined height <= currentTip), infer the post's mined height
  // from the earliest confirmed mint on that post so the post never looks newer than its own mints.
  const earliestConfirmedMintHeightByPost = new Map<string, number>()
  for (const event of events) {
    if (event.type !== 'mint' || !event.targetTxid || event.blockHeight <= 0) continue
    const mintMinedHeight = event.blockHeight + 1
    if (currentTip > 0 && mintMinedHeight <= currentTip) {
      const key = event.targetTxid.toLowerCase()
      const prev = earliestConfirmedMintHeightByPost.get(key)
      if (prev === undefined || mintMinedHeight < prev) {
        earliestConfirmedMintHeightByPost.set(key, mintMinedHeight)
      }
    }
  }
  for (const event of events) {
    if (event.type === 'post' && event.blockHeight <= 0) {
      const inferred = earliestConfirmedMintHeightByPost.get(event.txid.toLowerCase())
      if (inferred !== undefined) {
        event.blockHeight = inferred
      }
    }
  }

  // Pre-compute transitive causal sort keys so mints/replies targeting a post in this batch
  // never sort older than their parent post (even for historical mints without `timestamp`).
  const maxSeenHeight = Math.max(
    currentTip,
    ...events.map((e) => e.blockHeight)
  )
  const mempoolSortHeight = maxSeenHeight + 1
  const sortMeta = new Map<string, { height: number; timeMs: number }>()
  for (const event of events) {
    const height =
      event.blockHeight <= 0
        ? mempoolSortHeight
        : event.type === 'mint'
          ? event.blockHeight + 1
          : event.blockHeight
    const parsedMs = Date.parse(event.timestamp)
    sortMeta.set(event.id, {
      height,
      timeMs: Number.isFinite(parsedMs) ? parsedMs : 0,
    })
  }

  const postMetaByTxid = new Map<string, { height: number; timeMs: number }>()
  for (const event of events) {
    if (event.type === 'post') {
      const meta = sortMeta.get(event.id)
      if (meta) postMetaByTxid.set(event.txid.toLowerCase(), meta)
    }
  }

  for (const event of events) {
    if (event.type === 'post' || !event.targetTxid) continue
    const parentMeta = postMetaByTxid.get(event.targetTxid.toLowerCase())
    const meta = sortMeta.get(event.id)
    if (!parentMeta || !meta) continue
    if (meta.height < parentMeta.height) {
      meta.height = parentMeta.height
      if (event.type === 'mint' && parentMeta.height > 1) {
        event.blockHeight = parentMeta.height - 1
      }
    }
    if (meta.height === parentMeta.height && meta.timeMs <= parentMeta.timeMs) {
      meta.timeMs = parentMeta.timeMs + 1
    }
  }

  const TYPE_RECENCY_RANK: Record<PulseEventType, number> = {
    mint: 2,
    reply: 1,
    post: 0,
  }

  events.sort((a, b) => {
    const aMeta = sortMeta.get(a.id)!
    const bMeta = sortMeta.get(b.id)!
    const heightDiff = bMeta.height - aMeta.height
    if (heightDiff !== 0) return heightDiff
    const timeDiff = bMeta.timeMs - aMeta.timeMs
    if (timeDiff !== 0) return timeDiff
    return TYPE_RECENCY_RANK[b.type] - TYPE_RECENCY_RANK[a.type]
  })

  return {
    events: events.slice(0, limit * 2),
    fetchedAt: nowIso,
  }
}

export async function loadOverlayPulse(options?: {
  limit?: number
  refresh?: boolean
}): Promise<PulseSnapshot> {
  const limit = Math.min(Math.max(options?.limit ?? 40, 10), 80)
  const refresh = Boolean(options?.refresh)
  const epoch = `${getOverlayCacheEpoch('posts')}:${getOverlayCacheEpoch('locks')}`

  if (refresh) {
    return buildPulseSnapshot(limit, true)
  }

  return getPulseCache().getOrLoad(`pulse:${limit}`, epoch, () =>
    buildPulseSnapshot(limit, false)
  )
}
