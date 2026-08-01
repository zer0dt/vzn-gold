import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

type GetOrCreateProfileOptions = {
  select?: string
}

export type OwnerProfileInput = {
  ownerAddress: string
  paymentAddress?: string | null
  identityPublicKey?: string | null
  username?: string | null
  bapId?: string | null
}

export type WalletProfile = {
  user_id: string
  username: string | null
  avatar_url: string | null
  owner_address: string | null
  payment_address: string | null
  bap_id?: string | null
  created_at?: string | null
  updated_at?: string | null
}

function defaultUsernameFromAddress(ownerAddress: string): string {
  const trimmed = ownerAddress.trim()
  if (trimmed.length <= 12) return trimmed || 'User'
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`
}

/**
 * Find or create a profile keyed by BAP id (preferred) or owner address.
 * Uses service-role client — no Supabase Auth user required.
 */
export async function getOrCreateProfileByOwnerAddress(
  supabase: SupabaseClient,
  input: OwnerProfileInput,
  options: GetOrCreateProfileOptions = {}
): Promise<WalletProfile> {
  const select =
    options.select ??
    'user_id, username, avatar_url, owner_address, payment_address, bap_id, created_at, updated_at'
  const ownerAddress = input.ownerAddress.trim()
  if (!ownerAddress) {
    throw new Error('ownerAddress is required')
  }
  const bapId = input.bapId?.trim() || null

  let existing: WalletProfile | null = null

  if (bapId) {
    const { data, error } = await supabase
      .from('profiles')
      .select(select)
      .eq('bap_id', bapId)
      .maybeSingle()
    if (error) throw error
    existing = data as unknown as WalletProfile | null
  }

  if (!existing) {
    const { data, error } = await supabase
      .from('profiles')
      .select(select)
      .eq('owner_address', ownerAddress)
      .maybeSingle()
    if (error) throw error
    existing = data as unknown as WalletProfile | null
  }

  const timestamp = new Date().toISOString()

  if (existing) {
    const patch: Record<string, unknown> = { updated_at: timestamp }
    if (input.paymentAddress) {
      patch.payment_address = input.paymentAddress
    }
    if (ownerAddress && existing.owner_address !== ownerAddress) {
      patch.owner_address = ownerAddress
    }
    if (bapId && !existing.bap_id) {
      patch.bap_id = bapId
    }

    const matchColumn = existing.bap_id ? 'bap_id' : 'owner_address'
    const matchValue = existing.bap_id || ownerAddress

    const { data: updated, error: updateError } = await supabase
      .from('profiles')
      .update(patch)
      .eq(matchColumn, matchValue)
      .select(select)
      .single()

    if (updateError || !updated) {
      throw updateError ?? new Error('Failed to update profile')
    }
    return updated as unknown as WalletProfile
  }

  const { data: created, error: createError } = await supabase
    .from('profiles')
    .insert({
      user_id: randomUUID(),
      username: input.username?.trim() || defaultUsernameFromAddress(ownerAddress),
      owner_address: ownerAddress,
      payment_address: input.paymentAddress ?? null,
      bap_id: bapId,
      avatar_url: null,
      created_at: timestamp,
      updated_at: timestamp,
    })
    .select(select)
    .single()

  if (createError || !created) {
    if (createError?.code === '23505') {
      // Race on bap_id or owner_address unique index
      if (bapId) {
        const { data: raced, error: raceError } = await supabase
          .from('profiles')
          .select(select)
          .eq('bap_id', bapId)
          .maybeSingle()
        if (!raceError && raced) {
          return raced as unknown as WalletProfile
        }
      }
      const { data: raced, error: raceError } = await supabase
        .from('profiles')
        .select(select)
        .eq('owner_address', ownerAddress)
        .single()
      if (raceError || !raced) {
        throw raceError ?? createError
      }
      return raced as unknown as WalletProfile
    }
    throw createError ?? new Error('Failed to create profile')
  }

  return created as unknown as WalletProfile
}
