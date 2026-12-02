import {
  fetchIndexedBapIdentity,
  fetchIndexedBapProfile,
  indexedBapProfile,
} from '@/app/lib/bap/identity'
import { resolveBsocialAuthorsByAddress } from '@/app/lib/overlay/bsocial-identity'
import type { Profile } from '@/types'

export type SessionDisplayProfile = {
  username: string | null
  avatar_url: string | null
  cover_url: string | null
  bap_id: string | null
  owner_address: string | null
  payment_address: string | null
}

/** Resolve a wallet address to its BAP id via the bsocial overlay, then name/avatar via 1Sat. */
export async function resolveSessionDisplayProfile(params: {
  ownerAddress: string
  bapId?: string | null
  paymentAddress?: string | null
}): Promise<SessionDisplayProfile> {
  const ownerAddress = params.ownerAddress.trim()
  let bapId = params.bapId?.trim() || null

  if (!bapId && ownerAddress) {
    const authors = await resolveBsocialAuthorsByAddress([ownerAddress]).catch(
      () => new Map()
    )
    bapId = authors.get(ownerAddress)?.bap_id ?? null
  }

  if (!bapId) {
    return {
      username: null,
      avatar_url: null,
      cover_url: null,
      bap_id: null,
      owner_address: ownerAddress || null,
      payment_address: params.paymentAddress ?? null,
    }
  }

  const published = await fetchIndexedBapProfile(bapId)
  return {
    username: published?.name ?? null,
    avatar_url: published?.avatar_url ?? null,
    cover_url: published?.cover_url ?? null,
    bap_id: bapId,
    owner_address: ownerAddress || null,
    payment_address: params.paymentAddress ?? null,
  }
}

/** Public profile page shape from a BAP id alone. */
export async function profileFromBapId(bapId: string): Promise<Profile | null> {
  const key = bapId.trim()
  if (!key) return null
  const indexed = await fetchIndexedBapIdentity(key)
  const fields = indexedBapProfile(indexed)
  if (!indexed?.idKey) {
    if (!looksLikeBapId(key)) return null
    const now = new Date().toISOString()
    return {
      user_id: '',
      username: null,
      avatar_url: null,
      cover_url: null,
      bap_id: key,
      owner_address: null,
      payment_address: null,
      created_at: now,
      updated_at: now,
    }
  }
  const now = new Date().toISOString()
  return {
    user_id: indexed.rootAddress ?? '',
    username: fields?.name ?? null,
    avatar_url: fields?.avatar_url ?? null,
    cover_url: fields?.cover_url ?? null,
    description: fields?.description ?? null,
    bap_id: indexed.idKey,
    owner_address: indexed.rootAddress ?? null,
    payment_address: null,
    created_at: now,
    updated_at: now,
  }
}

function looksLikeBapId(value: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{20,40}$/.test(value)) return false
  // A BAP id is base58(hash160) and can start with 1 or 3. Mainnet addresses
  // that start that way are 33–34 characters.
  if ((value.startsWith('1') || value.startsWith('3')) && value.length >= 33) {
    return false
  }
  return true
}
