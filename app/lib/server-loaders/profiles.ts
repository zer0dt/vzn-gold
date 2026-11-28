import { cache } from 'react'

import { profileFromBapId } from '@/app/lib/auth/session-profile'
import type { Profile } from '@/types'

/** Only BAP ids resolve; legacy username paths have no overlay lookup. */
export const getProfileByUsername = cache(
  async (username: string): Promise<Profile | null> => {
    const trimmed = username.trim()
    if (!looksLikeBapId(trimmed)) return null
    return profileFromBapId(trimmed)
  }
)

export const getProfileByBapId = cache(
  async (bapId: string): Promise<Profile | null> => profileFromBapId(bapId)
)

function looksLikeBapId(value: string): boolean {
  if (!/^[1-9A-HJ-NP-Za-km-z]{20,40}$/.test(value)) return false
  // A BAP id is base58(hash160) and can start with 1 or 3. Mainnet addresses
  // that start that way are 33–34 characters.
  if ((value.startsWith('1') || value.startsWith('3')) && value.length >= 33) {
    return false
  }
  return true
}
