import type { Profile } from '@/types'

export function buildFallbackProfile(
  userId: string | null | undefined,
  fallbackUsername = 'Anon'
): Profile {
  const now = new Date().toISOString()

  return {
    user_id: userId ?? '',
    username: fallbackUsername,
    avatar_url: null,
    cover_url: null,
    created_at: now,
    updated_at: now,
  }
}
