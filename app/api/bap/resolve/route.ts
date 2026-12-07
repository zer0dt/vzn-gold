import { NextResponse } from 'next/server'

import {
  fetchIndexedBapIdentity,
  indexedBapProfile,
  resolveAuthorsByAddress,
  type IndexedBapIdentity,
} from '@/app/lib/bap/identity'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { fetchRecentOverlayPosts } from '@/app/lib/overlay/bsocial'
import { loadOverlayLockLikes } from '@/app/lib/overlay/lock-likes'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

export type BapRecipientMatch = {
  bapId: string
  address: string
  name: string | null
  avatar: string | null
}

const REGISTRY_CACHE_TTL_MS = 60_000
let cachedProfiles: { expiresAt: number; list: BapRecipientMatch[] } | null = null

function identityToMatch(identity: IndexedBapIdentity | null): BapRecipientMatch | null {
  if (!identity) return null
  const bapId = identity.idKey?.trim()
  if (!bapId) return null
  const address =
    identity.currentAddress?.trim() ||
    identity.addresses?.[identity.addresses.length - 1]?.address?.trim() ||
    identity.rootAddress?.trim() ||
    ''
  if (!address) return null
  const profile = indexedBapProfile(identity)
  return {
    bapId,
    address,
    name: profile?.name?.trim() || null,
    avatar: profile?.avatar_url ?? null,
  }
}

async function searchBapIdentities(query: string, limit = 12): Promise<IndexedBapIdentity[]> {
  const stackUrl = getOneSatStackUrl()
  const url = `${stackUrl}/1sat/bap/identity/search?q=${encodeURIComponent(query)}&limit=${limit}`
  const res = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    headers: overlayUpstreamHeaders(stackUrl, { accept: 'application/json' }),
  })
  if (!res.ok) return []
  const body = (await res.json().catch(() => null)) as unknown
  return Array.isArray(body) ? (body as IndexedBapIdentity[]) : []
}

async function loadRegisteredVznBapProfiles(): Promise<BapRecipientMatch[]> {
  const now = Date.now()
  if (cachedProfiles && cachedProfiles.expiresAt > now) {
    return cachedProfiles.list
  }

  const [posts, lockLikes] = await Promise.all([
    fetchRecentOverlayPosts({ limit: 150, offset: 0, app: DEFAULT_APP_NAME }).catch(() => []),
    loadOverlayLockLikes().catch(() => []),
  ])

  const addresses = new Set<string>()
  for (const post of posts) {
    if (post.authorAddress?.trim()) addresses.add(post.authorAddress.trim())
  }
  for (const like of lockLikes) {
    if (like.locker_address?.trim()) addresses.add(like.locker_address.trim())
    if (like.creator_address?.trim()) addresses.add(like.creator_address.trim())
  }

  const authorByAddress = await resolveAuthorsByAddress(Array.from(addresses))
  const byBapId = new Map<string, BapRecipientMatch>()

  for (const [address, author] of authorByAddress.entries()) {
    const bapId = author.bap_id?.trim()
    if (!bapId) continue
    if (byBapId.has(bapId)) continue
    byBapId.set(bapId, {
      bapId,
      address,
      name: author.username?.trim() || null,
      avatar: author.avatar_url ?? null,
    })
  }

  const list = Array.from(byBapId.values()).sort((a, b) => {
    if (a.name && !b.name) return -1
    if (!a.name && b.name) return 1
    if (a.name && b.name) return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    return a.bapId.localeCompare(b.bapId)
  })

  cachedProfiles = { expiresAt: now + REGISTRY_CACHE_TTL_MS, list }
  return list
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const raw = searchParams.get('q')?.trim() ?? ''
  const query = raw.replace(/^@+/, '').trim()

  try {
    const registered = await loadRegisteredVznBapProfiles()

    if (!query) {
      return NextResponse.json({ matches: registered })
    }

    const needle = query.toLowerCase()
    const matches: BapRecipientMatch[] = []
    const seen = new Set<string>()
    const pushUnique = (item: BapRecipientMatch | null) => {
      if (!item?.bapId || !item.address) return
      if (seen.has(item.bapId)) return
      seen.add(item.bapId)
      matches.push(item)
    }

    // 1. Matching registered VZN.gold BAP profiles first
    for (const profile of registered) {
      if (
        profile.bapId.toLowerCase().includes(needle) ||
        profile.name?.toLowerCase().includes(needle)
      ) {
        pushUnique(profile)
      }
    }

    // 2. Also query 1sat-stack BAP index for any other BAP ID / handle
    if (query.length >= 2) {
      const [exactIdentity, searchResults] = await Promise.all([
        query.length >= 20
          ? fetchIndexedBapIdentity(query).catch(() => null)
          : Promise.resolve(null),
        searchBapIdentities(query, 10).catch(() => []),
      ])
      pushUnique(identityToMatch(exactIdentity))
      for (const identity of searchResults) {
        pushUnique(identityToMatch(identity))
      }
    }

    return NextResponse.json({ matches: matches.slice(0, 25) })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return NextResponse.json({ error: message, matches: [] }, { status: 502 })
  }
}
