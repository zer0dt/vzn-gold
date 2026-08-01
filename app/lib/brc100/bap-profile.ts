'use client'

import {
  computeBapId,
  createContext,
  getProfile,
  inscribe,
  updateProfile,
  type OneSatContext,
  type ProfileResponse,
} from '@1sat/actions'
import { OneSatServices } from '@1sat/client'
import { ONESAT_MAINNET_CONTENT_URL } from '@1sat/types'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'

export type BapPersonProfile = {
  '@type'?: string
  name?: string
  image?: string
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
}

export type SaveBapProfileResult = {
  bapId: string
  profile: BapPersonProfile
  username: string | null
  avatar_url: string | null
  txid?: string
}

function getOneSatCtx(): OneSatContext {
  const wallet = getBrc100WalletClient()
  return createContext(wallet, {
    chain: 'main',
    services: new OneSatServices('main'),
    // Run apply locally (sigma anchor, etc.). Metanet has no 1Sat permission
    // module to do it; wallet proxy strips reserved `p 1sat` names.
    isBaseWallet: true,
  })
}

/** Map BAP image (1sat:// or https) to a browser-displayable URL. */
export function resolveAvatarDisplayUrl(
  image: string | null | undefined
): string | null {
  if (!image || typeof image !== 'string') return null
  const trimmed = image.trim()
  if (!trimmed) return null

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }

  const match = trimmed.match(/^1sat:\/\/([a-fA-F0-9]+)\.(\d+)$/)
  if (match) {
    const [, txid, vout] = match
    return `${ONESAT_MAINNET_CONTENT_URL}/${txid}_${vout}`
  }

  return trimmed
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
async function resolveAvatarImage(
  file: File,
  uploadFallback?: (file: File) => Promise<string>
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
      throw new Error(mint.error || 'Failed to inscribe avatar')
    }
    return `1sat://${mint.txid}.0`
  } catch (error) {
    if (!uploadFallback) throw error
    console.warn('[bap] on-chain avatar inscribe failed; using storage fallback', error)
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
}): Promise<void> {
  const body: Record<string, unknown> = {}
  if (patch.bap_id !== undefined) body.bap_id = patch.bap_id
  if (patch.avatar_url !== undefined) body.avatar_url = patch.avatar_url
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
 * then mirror name + avatar into Supabase.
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
    next.image = await resolveAvatarImage(input.avatarFile, input.uploadAvatarFallback)
  }

  const result = await updateProfile.execute(ctx, { profile: next })
  if (result.error) {
    throw new Error(result.error)
  }

  const rawName =
    typeof next.name === 'string' && next.name.trim() ? next.name.trim() : null
  const username = rawName ? toUsernameSlug(rawName) : null
  const avatar_url = resolveAvatarDisplayUrl(
    typeof next.image === 'string' ? next.image : null
  )

  await mirrorToSupabase({
    bap_id: result.bapId || bapId,
    username,
    avatar_url,
  })

  return {
    bapId: result.bapId || bapId,
    profile: next,
    username,
    avatar_url,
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

    const username =
      typeof profile.name === 'string' && profile.name.trim()
        ? profile.name.trim()
        : null
    const avatar_url = resolveAvatarDisplayUrl(
      typeof profile.image === 'string' ? profile.image : null
    )

    // Persist identity first so a username conflict cannot block bap_id.
    await mirrorToSupabase({ bap_id: bapId })
    if (username || avatar_url) {
      try {
        await mirrorToSupabase({
          ...(username ? { username } : {}),
          ...(avatar_url ? { avatar_url } : {}),
        })
      } catch (error) {
        console.warn('[bap] mirrored bap_id but name/avatar sync failed:', error)
      }
    }
    return { bapId, username, avatar_url }
  } catch (error) {
    console.warn('[bap] sync after login failed:', error)
    return null
  }
}
