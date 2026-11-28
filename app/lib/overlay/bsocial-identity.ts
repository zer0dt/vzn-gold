import {
  authorFromIdentity,
  fetchIndexedBapIdentity,
  indexedBapProfile,
  type BapAuthor,
  type IndexedBapIdentity,
} from '@/app/lib/bap/identity'
import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const BATCH_SIZE = 500
const HIT_TTL_MS = 10 * 60 * 1000
/** Short so a locker shows up soon after the BAP processor indexes their identity. */
const MISS_TTL_MS = 60 * 1000

type CacheEntry = { author: BapAuthor | null; expiresAt: number }

const globalCache = globalThis as typeof globalThis & {
  __vznBsocialAuthorCache?: Map<string, CacheEntry>
}
const authorCache = (globalCache.__vznBsocialAuthorCache ??= new Map())

type ByAddressesResponse = {
  status?: string
  message?: string
  result?: Record<string, IndexedBapIdentity>
}

async function fetchIdentitiesByAddresses(
  addresses: string[]
): Promise<Record<string, IndexedBapIdentity>> {
  const stackUrl = getBsocialStackUrl()
  const response = await fetch(
    `${stackUrl}/1sat/bap/identity/by-addresses`,
    {
      method: 'POST',
      headers: overlayUpstreamHeaders(stackUrl, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ addresses }),
      cache: 'no-store',
    }
  )
  const body = (await response.json().catch(() => ({}))) as ByAddressesResponse
  if (!response.ok || body.status !== 'OK') {
    throw new Error(
      `bsocial identity lookup failed (${response.status}): ${body.message ?? 'unknown error'}`
    )
  }
  return body.result ?? {}
}

/**
 * The local overlay knows which BAP id an address belongs to, but its alias profile lags the
 * chain. The published name and avatar come from the same 1Sat lookup the `/bap/[bapId]` page uses.
 */
async function withPublishedProfile(author: BapAuthor | null): Promise<BapAuthor | null> {
  if (!author) return null
  const published = indexedBapProfile(await fetchIndexedBapIdentity(author.bap_id))
  if (!published) return author
  return {
    ...author,
    username: published.name ?? author.username,
    avatar_url: published.avatar_url ?? author.avatar_url,
    cover_url: published.cover_url ?? author.cover_url,
  }
}

/**
 * Map addresses to BAP authors from the bsocial overlay. Matches both the root address that
 * created an identity (what a lock-like reward pays) and its rotated signing addresses.
 * Addresses without an indexed identity are absent from the result.
 */
export async function resolveBsocialAuthorsByAddress(
  addresses: string[]
): Promise<Map<string, BapAuthor>> {
  const unique = [...new Set(addresses.map((value) => value.trim()).filter(Boolean))]
  const result = new Map<string, BapAuthor>()
  const now = Date.now()
  const pending: string[] = []

  for (const address of unique) {
    const cached = authorCache.get(address)
    // A hit with no name is incomplete: the overlay had the id before 1Sat's profile was read.
    if (cached && cached.expiresAt > now && (cached.author === null || cached.author.username)) {
      if (cached.author) result.set(address, cached.author)
    } else {
      pending.push(address)
    }
  }

  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE)
    const identities = await fetchIdentitiesByAddresses(batch)
    for (const address of batch) {
      const author = await withPublishedProfile(authorFromIdentity(identities[address] ?? null))
      authorCache.set(address, {
        author,
        expiresAt: now + (author ? HIT_TTL_MS : MISS_TTL_MS),
      })
      if (author) result.set(address, author)
    }
  }

  return result
}
