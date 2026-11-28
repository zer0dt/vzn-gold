'use client'

import { computeBapId, getProfile } from '@1sat/actions'
import { fetchIndexedBapIdentity } from '@/app/lib/bap/identity'
import { resolveBapMediaUrl } from '@/app/lib/bap/media'
import { getOneSatCtx } from '@/app/lib/brc100/onesat-context'

export {
  bapMediaFallbackUrl,
  mediaProxyUrl,
  onesatContentUrl,
  parseBapMediaOutpoint,
  resolveBapMediaUrl,
  type BapMediaOutpoint,
} from '@/app/lib/bap/media'

export type BapPersonProfile = {
  '@type'?: string
  name?: string
  image?: string
  /** Cover / banner — matches overlay `/v1/person/header/:bapId`. */
  header?: string
  description?: string
  [key: string]: unknown
}

export async function computeOwnBapId(): Promise<string> {
  return computeBapId(getOneSatCtx())
}

async function persistSessionBapId(bapId: string): Promise<void> {
  const res = await fetch('/api/profiles/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ bap_id: bapId }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(
      (err as { error?: string }).error || 'Failed to save BAP id on the session'
    )
  }
}

/**
 * Latest published identity: the 1Sat indexer first (HandCash Desktop
 * publishes there and keeps no `bap` basket alias), then the wallet's own
 * alias output for wallets the indexer has not caught up with.
 */
async function loadPublishedBapProfile(bapId: string): Promise<BapPersonProfile> {
  const indexed = await fetchIndexedBapIdentity(bapId)
  if (indexed?.identity) return indexed.identity as BapPersonProfile

  try {
    const result = await getProfile.execute(getOneSatCtx(), {})
    if (!result.error) return (result.profile ?? {}) as BapPersonProfile
    if (!result.error.startsWith('no-profile')) {
      console.warn('[bap] sync after login skipped:', result.error)
    }
  } catch (error) {
    console.warn('[bap] sync after login skipped:', error)
  }
  return {}
}

/**
 * Load the published 1Sat identity and store its BAP id on the session cookie.
 * Name and avatar stay on 1Sat; this only returns them for the current login UI.
 */
export async function syncPublishedBapProfile(): Promise<{
  bapId: string
  username: string | null
  avatar_url: string | null
  cover_url: string | null
} | null> {
  try {
    const bapId = await computeBapId(getOneSatCtx())
    const profile = await loadPublishedBapProfile(bapId)

    const username =
      typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim()
        : null
    const avatar_url = resolveBapMediaUrl(
      typeof profile.image === 'string' ? profile.image : null
    )
    const cover_url = resolveBapMediaUrl(
      typeof profile.header === 'string' ? profile.header : null
    )

    await persistSessionBapId(bapId)
    return { bapId, username, avatar_url, cover_url }
  } catch (error) {
    console.warn('[bap] sync after login failed:', error)
    return null
  }
}
