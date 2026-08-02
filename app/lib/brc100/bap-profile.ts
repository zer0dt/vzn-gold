'use client'

import {
  computeBapId,
  getProfile,
  inscribe,
  updateProfile,
  type ProfileResponse,
} from '@1sat/actions'
import { ONESAT_MAINNET_CONTENT_URL } from '@1sat/types'
import { getOneSatCtx } from '@/app/lib/brc100/onesat-context'

export type BapPersonProfile = {
  '@type'?: string
  name?: string
  image?: string
  /** Cover / banner — matches overlay `/v1/person/header/:bapId`. */
  header?: string
  description?: string
  [key: string]: unknown
}

export type SaveBapProfileInput = {
  name?: string
  description?: string
  avatarFile?: File | null
  /** HTTPS URL already hosted (skips inscribe). */
  imageUrl?: string | null
  /**
   * Used when on-chain inscribe fails (Metanet sigma noSend/BEEF is incompatible).
   * Should upload the file and return a public https URL.
   */
  uploadAvatarFallback?: (file: File) => Promise<string>
  coverFile?: File | null
  /** HTTPS URL already hosted for cover (skips inscribe). */
  headerUrl?: string | null
  uploadCoverFallback?: (file: File) => Promise<string>
}

export type SaveBapProfileResult = {
  bapId: string
  profile: BapPersonProfile
  username: string | null
  avatar_url: string | null
  cover_url: string | null
  txid?: string
}

const CONTENT_OUTPOINT_RE =
  /(?:^|\/)(?:content|media)\/([0-9a-f]{64})_([0-9]{1,4})(?:\?|$)/i

export type BapMediaOutpoint = { txid: string; vout: string }

/** Canonical 1Sat content CDN URL stored in Supabase. */
export function onesatContentUrl(txid: string, vout: number | string): string {
  return `${ONESAT_MAINNET_CONTENT_URL}/${txid.toLowerCase()}_${vout}`
}

/** Local media proxy — raw-tx extract when the 1Sat CDN is not indexed yet. */
export function mediaProxyUrl(txid: string, vout: number | string): string {
  return `/api/media/${txid.toLowerCase()}_${vout}`
}

/** Extract inscription outpoint from 1sat://, CDN, or /api/media URLs. */
export function parseBapMediaOutpoint(
  value: string | null | undefined
): BapMediaOutpoint | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const oneSat = trimmed.match(/^1sat:\/\/([a-fA-F0-9]+)\.(\d+)$/)
  if (oneSat) return { txid: oneSat[1]!.toLowerCase(), vout: oneSat[2]! }

  const outpoint = trimmed.match(CONTENT_OUTPOINT_RE)
  if (outpoint) return { txid: outpoint[1]!.toLowerCase(), vout: outpoint[2]! }

  return null
}

/**
 * Map BAP media to the canonical browser/CDN URL for Supabase storage.
 * Inscriptions → `https://api.1sat.app/content/{txid}_{vout}`.
 * Hosted HTTPS (storage fallback) stays as-is.
 */
export function resolveBapMediaUrl(
  value: string | null | undefined
): string | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const outpoint = parseBapMediaOutpoint(trimmed)
  if (outpoint) {
    return onesatContentUrl(outpoint.txid, outpoint.vout)
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }

  return trimmed
}

/** `/api/media/...` fallback for an inscription URL (null for plain HTTPS uploads). */
export function bapMediaFallbackUrl(
  value: string | null | undefined
): string | null {
  const outpoint = parseBapMediaOutpoint(value)
  if (!outpoint) return null
  return mediaProxyUrl(outpoint.txid, outpoint.vout)
}

/** @deprecated Prefer resolveBapMediaUrl — kept for existing call sites. */
export function resolveAvatarDisplayUrl(
  image: string | null | undefined
): string | null {
  return resolveBapMediaUrl(image)
}

export async function computeOwnBapId(): Promise<string> {
  return computeBapId(getOneSatCtx())
}

export async function loadBapProfile(): Promise<ProfileResponse> {
  const result: ProfileResponse = await getProfile.execute(getOneSatCtx(), {})
  if (result.error) {
    throw new Error(result.error)
  }
  return result
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  let binary = ''
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary)
}

/**
 * Prefer a plain on-chain inscription (no sigma). Metanet rejects the sigma
 * path with `inputBEEF must be proof data for <noSendChange>`. Fall back to
 * hosted HTTPS when inscribe fails and a fallback uploader is provided.
 */
async function resolveInscribedImage(
  file: File,
  uploadFallback?: (file: File) => Promise<string>,
  label = 'image'
): Promise<string> {
  try {
    const base64Content = await fileToBase64(file)
    const mint = await inscribe.execute(getOneSatCtx(), {
      base64Content,
      contentType: file.type || 'image/png',
      // Sigma uses noSend + noSendChange; wallet-toolbox then requires inputBEEF
      // proofs for every change out — incompatible with Metanet today.
      signWithBAP: false,
    })
    if (mint.error || !mint.txid) {
      throw new Error(mint.error || `Failed to inscribe ${label}`)
    }
    return `1sat://${mint.txid}.0`
  } catch (error) {
    if (!uploadFallback) throw error
    console.warn(
      `[bap] on-chain ${label} inscribe failed; using storage fallback`,
      error
    )
    return uploadFallback(file)
  }
}

/** Map freeform BAP name → URL-safe Supabase username slug. */
export function toUsernameSlug(name: string): string | null {
  // Keep intentional leading/trailing `_` — BAP names like `zer0_dt_` are valid
  // usernames (`[a-zA-Z0-9_-]{3,32}`). Only collapse runs after replacing junk.
  const slug = name
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 32)
  if (slug.length < 3 || !/[a-zA-Z0-9]/.test(slug)) return null
  return slug
}

async function mirrorToSupabase(patch: {
  bap_id?: string
  username?: string | null
  avatar_url?: string | null
  cover_url?: string | null
}): Promise<void> {
  const body: Record<string, unknown> = {}
  if (patch.bap_id !== undefined) body.bap_id = patch.bap_id
  if (patch.avatar_url !== undefined) body.avatar_url = patch.avatar_url
  if (patch.cover_url !== undefined) body.cover_url = patch.cover_url
  if (patch.username !== undefined) {
    if (patch.username === null) {
      body.username = null
    } else {
      const slug = toUsernameSlug(patch.username)
      if (slug) body.username = slug
    }
  }

  const res = await fetch('/api/profiles/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(
      (err as { error?: string }).error || 'Failed to mirror profile to Supabase'
    )
  }
}

/**
 * Publish / update on-chain BAP ALIAS (auto-publishes ID if needed),
 * then mirror name + avatar + cover into Supabase.
 */
export async function saveBapProfile(
  input: SaveBapProfileInput
): Promise<SaveBapProfileResult> {
  const ctx = getOneSatCtx()
  const bapId = await computeBapId(ctx)

  let current: ProfileResponse
  try {
    current = await getProfile.execute(ctx, {})
  } catch {
    current = {}
  }
  if (current.error && !current.error.startsWith('no-profile')) {
    throw new Error(current.error)
  }

  const existing = (current.profile ?? {}) as BapPersonProfile
  const next: BapPersonProfile = {
    '@type': 'Person',
    ...existing,
  }

  if (input.name !== undefined) {
    const name = input.name.trim()
    if (name) next.name = name
    else delete next.name
  }
  if (input.description !== undefined) {
    const description = input.description.trim()
    if (description) next.description = description
    else delete next.description
  }

  if (input.imageUrl !== undefined) {
    const url = input.imageUrl?.trim()
    if (url) next.image = url
    else delete next.image
  } else if (input.avatarFile) {
    next.image = await resolveInscribedImage(
      input.avatarFile,
      input.uploadAvatarFallback,
      'avatar'
    )
  }

  if (input.headerUrl !== undefined) {
    const url = input.headerUrl?.trim()
    if (url) next.header = url
    else delete next.header
  } else if (input.coverFile) {
    next.header = await resolveInscribedImage(
      input.coverFile,
      input.uploadCoverFallback,
      'cover'
    )
  }

  const result = await updateProfile.execute(ctx, { profile: next })
  if (result.error) {
    throw new Error(result.error)
  }

  const rawName =
    typeof next.name === 'string' && next.name.trim() ? next.name.trim() : null
  const username = rawName ? toUsernameSlug(rawName) : null
  const avatar_url = resolveBapMediaUrl(
    typeof next.image === 'string' ? next.image : null
  )
  const cover_url = resolveBapMediaUrl(
    typeof next.header === 'string' ? next.header : null
  )

  await mirrorToSupabase({
    bap_id: result.bapId || bapId,
    username,
    avatar_url,
    cover_url,
  })

  return {
    bapId: result.bapId || bapId,
    profile: next,
    username,
    avatar_url,
    cover_url,
    txid: result.txid,
  }
}

/**
 * Read-only: compute bapId + load wallet BAP profile and mirror into Supabase.
 * Tolerates wallets with no published identity yet.
 */
export async function syncBapProfileToSupabase(): Promise<{
  bapId: string
  username: string | null
  avatar_url: string | null
  cover_url: string | null
} | null> {
  try {
    const ctx = getOneSatCtx()
    const bapId = await computeBapId(ctx)

    let profile: BapPersonProfile = {}
    try {
      const result = await getProfile.execute(ctx, {})
      if (result.error) {
        if (!result.error.startsWith('no-profile')) {
          console.warn('[bap] sync after login skipped:', result.error)
        }
      } else {
        profile = (result.profile ?? {}) as BapPersonProfile
      }
    } catch (error) {
      console.warn('[bap] sync after login skipped:', error)
    }

    const bapName =
      typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim()
        : null
    // On-chain BAP name wins when present. First-login default (username =
    // bapId) is owned by ensure-profile so we never clobber a custom slug.
    const username = bapName
    const avatar_url = resolveBapMediaUrl(
      typeof profile.image === 'string' ? profile.image : null
    )
    const cover_url = resolveBapMediaUrl(
      typeof profile.header === 'string' ? profile.header : null
    )

    // Persist identity first so a username conflict cannot block bap_id.
    await mirrorToSupabase({ bap_id: bapId })
    if (username || avatar_url || cover_url) {
      try {
        await mirrorToSupabase({
          ...(username ? { username } : {}),
          ...(avatar_url ? { avatar_url } : {}),
          ...(cover_url ? { cover_url } : {}),
        })
      } catch (error) {
        console.warn(
          '[bap] mirrored bap_id but name/avatar/cover sync failed:',
          error
        )
      }
    }
    return { bapId, username, avatar_url, cover_url }
  } catch (error) {
    console.warn('[bap] sync after login failed:', error)
    return null
  }
}
