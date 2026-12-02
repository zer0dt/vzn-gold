import {
  addressesFromIdentity,
  authorFromIdentity,
  bapIdFromRootAddress,
  fetchIndexedBapIdentity,
  type BapAuthor,
} from '@/app/lib/bap/identity'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import {
  fetchOverlayPostsByTxids,
  fetchRecentOverlayPosts,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import {
  loadOverlayLockLikes,
  type OverlayPostLockSummary,
} from '@/app/lib/overlay/lock-likes'
import { PROFILE_FEED_LIMIT, type ProfileFeedPage } from '@/app/lib/posts'

const MAX_OVERLAY_PAGES = 8

/** Identity-0 signers are not in the 1Sat address index. Match recent VZN posts by derived id. */
async function unpublishedProfilePage(params: {
  bapId: string
  offset: number
  limit: number
  author: BapAuthor | null
  tipHeight?: number
}): Promise<ProfileFeedPage> {
  let cursor = params.offset
  const kept: OverlayFeedPost[] = []
  let overlayExhausted = false

  for (let page = 0; page < MAX_OVERLAY_PAGES; page++) {
    const batch = await fetchRecentOverlayPosts({
      limit: params.limit,
      offset: cursor,
      app: DEFAULT_APP_NAME,
    })
    if (batch.length === 0) {
      overlayExhausted = true
      break
    }
    let consumed = 0
    for (const post of batch) {
      consumed += 1
      if (post.address && bapIdFromRootAddress(post.address) === params.bapId) {
        kept.push(post)
      }
      if (kept.length >= params.limit) break
    }
    cursor += consumed
    if (consumed < batch.length) break
    if (batch.length < params.limit) {
      overlayExhausted = true
      break
    }
    if (kept.length >= params.limit) break
  }

  const author = params.author ?? {
    bap_id: params.bapId,
    username: null,
    avatar_url: null,
    cover_url: null,
  }
  const tip =
    params.tipHeight && params.tipHeight > 0
      ? params.tipHeight
      : await getCachedBlockHeight().catch(() => 0)
  const data = await hydrateOverlayFeed(kept.slice(0, params.limit), author, {
    sortByRecency: true,
    tipHeight: tip > 0 ? tip : undefined,
  })
  return {
    data,
    nextPage: overlayExhausted ? null : cursor,
  }
}

export async function fetchBapOverlayProfilePage(params: {
  bapId: string
  offset: number
  limit?: number
  tipHeight?: number
}): Promise<ProfileFeedPage> {
  const limit = Math.min(params.limit ?? PROFILE_FEED_LIMIT, 50)
  const [identity, resolvedTip] = await Promise.all([
    fetchIndexedBapIdentity(params.bapId),
    params.tipHeight && params.tipHeight > 0
      ? Promise.resolve(params.tipHeight)
      : getCachedBlockHeight().catch(() => 0),
  ])
  const addressSet = new Set(addressesFromIdentity(identity))
  const author = authorFromIdentity(identity)

  if (addressSet.size === 0) {
    return unpublishedProfilePage({
      bapId: params.bapId,
      offset: Math.max(params.offset, 0),
      limit,
      author,
      tipHeight: resolvedTip,
    })
  }

  const addresses = [...addressSet]
  let overlayOffset = Math.max(params.offset, 0)
  const kept: OverlayFeedPost[] = []
  let overlayExhausted = false

  for (let page = 0; page < MAX_OVERLAY_PAGES; page++) {
    const batch = await fetchRecentOverlayPosts({
      limit,
      offset: overlayOffset,
      app: DEFAULT_APP_NAME,
      addresses,
    })
    overlayOffset += batch.length
    if (batch.length === 0) {
      overlayExhausted = true
      break
    }

    for (const post of batch) {
      if (post.address && addressSet.has(post.address)) {
        kept.push(post)
      }
    }

    if (batch.length < limit) {
      overlayExhausted = true
      break
    }
    if (kept.length >= limit) break
  }

  const data = await hydrateOverlayFeed(kept.slice(0, limit), author, {
    sortByRecency: true,
    tipHeight: resolvedTip > 0 ? resolvedTip : undefined,
  })
  return {
    data,
    nextPage: overlayExhausted ? null : overlayOffset,
  }
}

/** Author's posts ranked by active locked sats. */
export async function fetchBapOverlayProfileTopPage(params: {
  bapId: string
  offset: number
  tipHeight: number
  limit?: number
}): Promise<ProfileFeedPage> {
  const limit = Math.min(params.limit ?? PROFILE_FEED_LIMIT, 50)
  const page = Math.max(Math.floor(params.offset / limit), 0)

  const [identity, activeLikes] = await Promise.all([
    fetchIndexedBapIdentity(params.bapId),
    loadOverlayLockLikes({ tip: params.tipHeight }),
  ])
  const addressSet = new Set(addressesFromIdentity(identity))
  const author = authorFromIdentity(identity)
  if (addressSet.size === 0) return { data: [], nextPage: null }

  // Walk the author's recent posts and score by active locks.
  const posts: OverlayFeedPost[] = []
  let overlayOffset = 0
  for (let round = 0; round < MAX_OVERLAY_PAGES; round++) {
    const batch = await fetchRecentOverlayPosts({
      limit: 50,
      offset: overlayOffset,
      app: DEFAULT_APP_NAME,
      addresses: [...addressSet],
    })
    overlayOffset += batch.length
    for (const post of batch) {
      if (post.address && addressSet.has(post.address)) posts.push(post)
    }
    if (batch.length < 50) break
  }

  const active = activeLikes.filter((like) => like.unlock_height > params.tipHeight)
  const summaryByPost: Record<string, OverlayPostLockSummary> = {}
  for (const like of active) {
    const key = like.post_txid.toLowerCase()
    const existing = summaryByPost[key]
    if (existing) {
      existing.totalSats += like.sats_amount
      existing.count += 1
    } else {
      summaryByPost[key] = { totalSats: like.sats_amount, count: 1 }
    }
  }

  const ranked = posts
    .map((post) => ({
      post,
      sats: summaryByPost[post.txid.toLowerCase()]?.totalSats ?? 0,
    }))
    .filter((row) => row.sats > 0)
    .sort((a, b) => b.sats - a.sats)

  const slice = ranked.slice(page * limit, page * limit + limit)
  const data = await hydrateOverlayFeed(
    slice.map((row) => row.post),
    author,
    { lockSummaryByPost: summaryByPost }
  )
  return {
    data,
    nextPage: (page + 1) * limit < ranked.length ? (page + 1) * limit : null,
  }
}

/** Posts this identity locked (active locks only). */
export async function fetchBapOverlayProfileLikedPage(params: {
  bapId: string
  offset: number
  tipHeight: number
  limit?: number
}): Promise<ProfileFeedPage> {
  const limit = Math.min(params.limit ?? PROFILE_FEED_LIMIT, 50)
  const page = Math.max(Math.floor(params.offset / limit), 0)

  const [identity, allActive] = await Promise.all([
    fetchIndexedBapIdentity(params.bapId),
    loadOverlayLockLikes({ tip: params.tipHeight }),
  ])
  const addressSet = new Set(addressesFromIdentity(identity))
  if (addressSet.size === 0) return { data: [], nextPage: null }

  const active = allActive.filter(
    (like) =>
      like.unlock_height > params.tipHeight &&
      (addressSet.has(like.locker_address) ||
        (like.lock_address ? addressSet.has(like.lock_address) : false))
  )

  const postTxids = [...new Set(active.map((like) => like.post_txid))]
  const sliceTxids = postTxids.slice(page * limit, page * limit + limit)
  if (sliceTxids.length === 0) return { data: [], nextPage: null }

  const sliceSet = new Set(sliceTxids.map((txid) => txid.toLowerCase()))
  const summaryByPost: Record<string, OverlayPostLockSummary> = {}
  for (const txid of sliceSet) {
    summaryByPost[txid] = { totalSats: 0, count: 0 }
  }
  for (const like of allActive) {
    if (like.unlock_height <= params.tipHeight) continue
    const key = like.post_txid.toLowerCase()
    const entry = summaryByPost[key]
    if (!entry) continue
    entry.totalSats += like.sats_amount
    entry.count += 1
  }

  const overlays = await fetchOverlayPostsByTxids(sliceTxids)
  overlays.sort(
    (a, b) => sliceTxids.indexOf(a.txid) - sliceTxids.indexOf(b.txid)
  )
  const data = await hydrateOverlayFeed(overlays, null, {
    lockSummaryByPost: summaryByPost,
  })
  return {
    data,
    nextPage: (page + 1) * limit < postTxids.length ? (page + 1) * limit : null,
  }
}
