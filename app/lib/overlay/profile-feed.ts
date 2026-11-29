import {
  addressesFromIdentity,
  authorFromIdentity,
  bapIdFromRootAddress,
  fetchIndexedBapIdentity,
  type BapAuthor,
} from '@/app/lib/bap/identity'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import {
  fetchOverlayPostsByTxids,
  fetchRecentOverlayPosts,
  type OverlayFeedPost,
} from '@/app/lib/overlay/bsocial'
import { hydrateOverlayFeed } from '@/app/lib/overlay/hydrate-post'
import { loadOverlayLockLikes } from '@/app/lib/overlay/lock-likes'
import { PROFILE_FEED_LIMIT, type ProfileFeedPage } from '@/app/lib/posts'

const MAX_OVERLAY_PAGES = 8

/** Identity-0 signers are not in the 1Sat address index. Match recent VZN posts by derived id. */
async function unpublishedProfilePage(params: {
  bapId: string
  offset: number
  limit: number
  author: BapAuthor | null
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
  const data = await hydrateOverlayFeed(kept.slice(0, params.limit), author, {
    sortByRecency: true,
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
}): Promise<ProfileFeedPage> {
  const limit = Math.min(params.limit ?? PROFILE_FEED_LIMIT, 50)
  const identity = await fetchIndexedBapIdentity(params.bapId)
  const addressSet = new Set(addressesFromIdentity(identity))
  const author = authorFromIdentity(identity)

  if (addressSet.size === 0) {
    return unpublishedProfilePage({
      bapId: params.bapId,
      offset: Math.max(params.offset, 0),
      limit,
      author,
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

  const identity = await fetchIndexedBapIdentity(params.bapId)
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

  const active = (await loadOverlayLockLikes()).filter(
    (like) => like.unlock_height > params.tipHeight
  )
  const satsByPost = new Map<string, number>()
  for (const like of active) {
    satsByPost.set(
      like.post_txid,
      (satsByPost.get(like.post_txid) ?? 0) + like.sats_amount
    )
  }

  const ranked = posts
    .map((post) => ({
      post,
      sats: satsByPost.get(post.txid) ?? 0,
    }))
    .filter((row) => row.sats > 0)
    .sort((a, b) => b.sats - a.sats)

  const slice = ranked.slice(page * limit, page * limit + limit)
  const data = await hydrateOverlayFeed(
    slice.map((row) => row.post),
    author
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

  const identity = await fetchIndexedBapIdentity(params.bapId)
  const addressSet = new Set(addressesFromIdentity(identity))
  if (addressSet.size === 0) return { data: [], nextPage: null }

  const active = (await loadOverlayLockLikes()).filter(
    (like) =>
      like.unlock_height > params.tipHeight &&
      (addressSet.has(like.locker_address) ||
        (like.lock_address ? addressSet.has(like.lock_address) : false))
  )

  const postTxids = [...new Set(active.map((like) => like.post_txid))]
  const sliceTxids = postTxids.slice(page * limit, page * limit + limit)
  if (sliceTxids.length === 0) return { data: [], nextPage: null }

  const overlays = await fetchOverlayPostsByTxids(sliceTxids)
  overlays.sort(
    (a, b) => sliceTxids.indexOf(a.txid) - sliceTxids.indexOf(b.txid)
  )
  const data = await hydrateOverlayFeed(overlays, null)
  return {
    data,
    nextPage: (page + 1) * limit < postTxids.length ? (page + 1) * limit : null,
  }
}
