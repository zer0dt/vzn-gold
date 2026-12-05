import {
  authorFromIdentity,
  fetchIndexedBapIdentity,
  indexedBapProfile,
  type BapAuthor,
  type IndexedBapIdentity,
} from '@/app/lib/bap/identity'
import { setBoundedMapEntry } from '@/app/lib/overlay/single-flight-cache'
import { getBsocialStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'

const BATCH_SIZE = 500
const PROFILE_CONCURRENCY = 8
const HIT_TTL_MS = 10 * 60 * 1000
/** Short so a locker shows up soon after the BAP processor indexes their identity. */
const MISS_TTL_MS = 60 * 1000
const MAX_AUTHOR_CACHE_ENTRIES = 5_000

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
    if (cached && cached.expiresAt > now) {
      if (cached.author) result.set(address, cached.author)
    } else {
      pending.push(address)
    }
  }

  for (let i = 0; i < pending.length; i += BATCH_SIZE) {
    const batch = pending.slice(i, i + BATCH_SIZE)
    const identities = await fetchIdentitiesByAddresses(batch)

    // Deduplicate published profile lookups by BAP ID and run in bounded parallel batches.
    const baseAuthors = batch.map((address) => ({
      address,
      base: authorFromIdentity(identities[address] ?? null),
    }))
    const uniqueBapIds = [
      ...new Set(
        baseAuthors
          .map((entry) => entry.base?.bap_id)
          .filter((id): id is string => Boolean(id))
      ),
    ]
    const publishedByBapId = new Map<string, ReturnType<typeof indexedBapProfile>>()
    for (let j = 0; j < uniqueBapIds.length; j += PROFILE_CONCURRENCY) {
      const slice = uniqueBapIds.slice(j, j + PROFILE_CONCURRENCY)
      const fetched = await Promise.all(
        slice.map(async (bapId) => [bapId, indexedBapProfile(await fetchIndexedBapIdentity(bapId))] as const)
      )
      for (const [bapId, profile] of fetched) {
        publishedByBapId.set(bapId, profile)
      }
    }

    for (const { address, base } of baseAuthors) {
      const published = base ? publishedByBapId.get(base.bap_id) ?? null : null
      const author =
        base && published
          ? {
              ...base,
              username: published.name ?? base.username,
              avatar_url: published.avatar_url ?? base.avatar_url,
              cover_url: published.cover_url ?? base.cover_url,
            }
          : base
      setBoundedMapEntry(
        authorCache,
        address,
        {
          author,
          expiresAt: now + (author ? HIT_TTL_MS : MISS_TTL_MS),
        },
        MAX_AUTHOR_CACHE_ENTRIES
      )
      if (author) result.set(address, author)
    }
  }

  return result
}
