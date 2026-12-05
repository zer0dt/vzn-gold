import { Hash, Utils } from '@bsv/sdk'
import { ONESAT_MAINNET_URL } from '@1sat/types'

import { resolveBapMediaUrl } from '@/app/lib/bap/media'
import { DEFAULT_APP_NAME } from '@/app/lib/bsocial-payload'
import { setBoundedMapEntry } from '@/app/lib/overlay/single-flight-cache'
import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

/** `bap.Identity` from `POST /1sat/bap/identity/get`. */
export type IndexedBapIdentity = {
  _?: string
  idKey: string
  rootAddress?: string
  currentAddress?: string
  firstSeen?: number
  addresses?: { address: string; txId: string; block: number }[]
  identity?: Record<string, unknown>
}

export type IndexedBapProfile = {
  name: string | null
  avatar_url: string | null
  cover_url: string | null
  description: string | null
}

async function postBapIdentityEndpoint<T>(
  path: string,
  body: Record<string, unknown>,
  revalidateSeconds: number,
  tags?: string[]
): Promise<T | null> {
  const isServer = typeof window === 'undefined'
  const bases = isServer ? [getBsocialStackUrl(), ONESAT_MAINNET_URL] : [ONESAT_MAINNET_URL]
  const seen = new Set<string>()

  for (const base of bases) {
    const normalized = base.replace(/\/+$/, '')
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)

    try {
      const res = await fetch(`${normalized}${path}`, {
        method: 'POST',
        headers: overlayUpstreamHeaders(normalized, {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'VZN.gold/1.0',
        }),
        body: JSON.stringify(body),
        ...(isServer
          ? {
              next: {
                revalidate: revalidateSeconds,
                ...(tags ? { tags } : {}),
              },
            }
          : { cache: 'no-store' as const }),
      })
      if (res.ok) {
        return (await res.json()) as T
      }
    } catch {
      // Fall through to secondary endpoint.
    }
  }
  return null
}

/**
 * Latest published identity for a BAP ID. Prefers local 1sat-stack BAP overlay on the server
 * and falls back to the public 1Sat indexer on 404 or network failure.
 */
export async function fetchIndexedBapIdentity(
  idKey: string,
  init?: { revalidate?: number }
): Promise<IndexedBapIdentity | null> {
  const key = idKey.trim()
  if (!key) return null
  const data = await postBapIdentityEndpoint<IndexedBapIdentity>(
    '/1sat/bap/identity/get',
    { idKey: key },
    init?.revalidate ?? 60,
    [`bap-identity:${key}`]
  )
  return data?.idKey ? data : null
}

function stringField(
  identity: Record<string, unknown> | undefined,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = identity?.[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

/** Name / avatar / cover from a schema.org Person identity, media resolved to URLs. */
export function indexedBapProfile(
  identity: IndexedBapIdentity | null
): IndexedBapProfile | null {
  if (!identity?.identity) return null
  const person = identity.identity
  return {
    name: stringField(person, 'name', 'alternateName'),
    avatar_url: resolveBapMediaUrl(stringField(person, 'image', 'logo')),
    cover_url: resolveBapMediaUrl(stringField(person, 'header', 'banner')),
    description: stringField(person, 'description'),
  }
}

export async function fetchIndexedBapProfile(
  idKey: string
): Promise<IndexedBapProfile | null> {
  return indexedBapProfile(await fetchIndexedBapIdentity(idKey))
}

type BapDisplayFields = {
  bap_id?: string | null
  username: string | null
  avatar_url: string | null
  cover_url: string | null
}

/**
 * The on-chain BAP identity (published from HandCash Desktop) is the source of
 * truth for name / avatar / cover.
 */
export async function withIndexedBapIdentity<T extends BapDisplayFields>(
  profile: T
): Promise<T> {
  if (!profile.bap_id) return profile
  const indexed = await fetchIndexedBapProfile(profile.bap_id)
  if (!indexed) return profile
  return {
    ...profile,
    username: indexed.name ?? profile.username,
    avatar_url: indexed.avatar_url ?? profile.avatar_url,
    cover_url: indexed.cover_url ?? profile.cover_url,
  }
}

export type BapAuthor = {
  bap_id: string
  username: string | null
  avatar_url: string | null
  cover_url: string | null
}

type ValidByAddressResponse = {
  identity?: IndexedBapIdentity
  validityRecord?: { valid?: boolean; block?: number }
}

type AuthorCacheEntry = {
  author: BapAuthor | null
  expiresAt: number
}

const AUTHOR_HIT_TTL_MS = 10 * 60 * 1000
const AUTHOR_MISS_TTL_MS = 2 * 60 * 1000
const MAX_AUTHOR_CACHE_ENTRIES = 5_000
const authorCache = new Map<string, AuthorCacheEntry>()

export function clearBapAuthorCacheForBapId(bapId: string): void {
  const key = bapId.trim()
  if (!key) return
  for (const [address, entry] of authorCache.entries()) {
    if (entry.author?.bap_id === key) {
      authorCache.delete(address)
    }
  }
}

/**
 * Resolve an AIP signing address to the current BAP identity via
 * `POST /1sat/bap/identity/validByAddress`. Null on 404, invalid, or network error.
 */
export async function fetchBapIdentityByAddress(
  address: string
): Promise<IndexedBapIdentity | null> {
  const key = address.trim()
  if (!key) return null
  const data = await postBapIdentityEndpoint<ValidByAddressResponse>(
    '/1sat/bap/identity/validByAddress',
    { address: key },
    60
  )
  if (!data) return null
  if (data.validityRecord && data.validityRecord.valid === false) return null
  return data.identity?.idKey ? data.identity : null
}

export function addressesFromIdentity(
  identity: IndexedBapIdentity | null
): string[] {
  if (!identity) return []
  const values = [
    identity.currentAddress,
    identity.rootAddress,
    ...(identity.addresses ?? []).map((row) => row.address),
  ]
  return [...new Set(values.map((value) => value?.trim()).filter(Boolean))] as string[]
}

/**
 * BAP ID of an unpublished wallet: base58(ripemd160(sha256(identity-0 address))).
 * Matches `@1sat/actions` `computeBapId`. Only valid when the signer is still
 * identity-0 — a rotated signing key hashes to a different id.
 */
export function bapIdFromRootAddress(address: string): string | null {
  const trimmed = address.trim()
  if (!trimmed) return null
  try {
    return Utils.toBase58(Hash.hash160(trimmed, 'utf8'))
  } catch {
    return null
  }
}

function authorIfAddressBelongs(
  identity: IndexedBapIdentity | null,
  address: string
): BapAuthor | null {
  if (!identity?.idKey) return null
  if (!addressesFromIdentity(identity).includes(address)) return null
  return authorFromIdentity(identity)
}

export function authorFromIdentity(identity: IndexedBapIdentity | null): BapAuthor | null {
  if (!identity?.idKey) return null
  const profile = indexedBapProfile(identity)
  return {
    bap_id: identity.idKey,
    username: profile?.name ?? null,
    avatar_url: profile?.avatar_url ?? null,
    cover_url: profile?.cover_url ?? null,
  }
}

/**
 * Map AIP signing addresses → BAP authors. Only entries with a valid identity
 * are included. Cached so the New feed does not hit 1Sat once per post per page.
 */
export async function resolveAuthorsByAddress(
  addresses: string[]
): Promise<Map<string, BapAuthor>> {
  const unique = [...new Set(addresses.map((value) => value.trim()).filter(Boolean))]
  const result = new Map<string, BapAuthor>()
  if (unique.length === 0) return result

  const now = Date.now()
  const pending: string[] = []
  for (const address of unique) {
    const cached = authorCache.get(address)
    if (cached && cached.expiresAt > now) {
      if (cached.author) result.set(address, cached.author)
    } else {
      pending.push(address)
    }
  }

  if (pending.length === 0) return result

  const resolved = await Promise.all(
    pending.map(async (address) => {
      const identity = await fetchBapIdentityByAddress(address)
      const author = authorFromIdentity(identity)
      setBoundedMapEntry(
        authorCache,
        address,
        {
          author,
          expiresAt: now + (author ? AUTHOR_HIT_TTL_MS : AUTHOR_MISS_TTL_MS),
        },
        MAX_AUTHOR_CACHE_ENTRIES
      )
      return [address, author] as const
    })
  )

  for (const [address, author] of resolved) {
    if (author) result.set(address, author)
  }
  return result
}

/** BAP id for an identity-0 reward address the overlay has not published yet. */
export async function unpublishedAuthors(
  addresses: string[]
): Promise<Map<string, BapAuthor>> {
  const result = new Map<string, BapAuthor>()
  await Promise.all(
    addresses.map(async (address) => {
      const bapId = bapIdFromRootAddress(address)
      if (!bapId) return
      const indexed = await fetchIndexedBapIdentity(bapId)
      const published = authorIfAddressBelongs(indexed, address)
      result.set(
        address,
        published ?? {
          bap_id: bapId,
          username: null,
          avatar_url: null,
          cover_url: null,
        }
      )
    })
  )
  return result
}

/**
 * Published 1Sat identities for every signer. VZN posts with no published
 * identity still get a BAP id derived from the identity-0 address, and the
 * 1Sat name and avatar when `identity/get` has them.
 */
export async function resolveOverlayPostAuthors(
  posts: { address?: string | null; app?: string | null }[]
): Promise<Map<string, BapAuthor>> {
  const addresses = [
    ...new Set(posts.map((post) => post.address?.trim() || '').filter(Boolean)),
  ]
  const published = await resolveAuthorsByAddress(addresses)
  const missingVzn = [
    ...new Set(
      posts
        .filter(
          (post) =>
            post.app === DEFAULT_APP_NAME &&
            post.address &&
            !published.has(post.address.trim())
        )
        .map((post) => post.address!.trim())
    ),
  ]
  if (missingVzn.length === 0) return published
  const derived = await unpublishedAuthors(missingVzn)
  return new Map([...published, ...derived])
}
