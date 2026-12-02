import { cache } from 'react'

import { profileFromBapId } from '@/app/lib/auth/session-profile'
import type { Profile } from '@/types'

export const getProfileByBapId = cache(
  async (bapId: string): Promise<Profile | null> => profileFromBapId(bapId)
)
