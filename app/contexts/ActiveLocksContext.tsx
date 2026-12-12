'use client'

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useLikes } from '@/app/hooks/use-likes'
import { useAuth } from './AuthContext'
import { useBlockHeightContext } from './BlockHeightContext'

interface ActiveLocks {
  userId: string | null
  postIds: ReadonlySet<string>
  totalSats: number | null
  isLoading: boolean
}

const ActiveLocksContext = createContext<ActiveLocks | null>(null)

// Index the sidebar's wallet query once, not once per post in the feed.
export function ActiveLocksProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const userId = user?.id ?? null
  const { blockHeight } = useBlockHeightContext()
  const { data, isLoading } = useLikes({ userId, tab: 'active', blockHeight })
  const value = useMemo(() => ({
    userId,
    postIds: new Set(data?.likes.map(like => like.post_txid.toLowerCase())),
    totalSats: data?.totalSatsLocked ?? null,
    isLoading: blockHeight <= 0 || isLoading,
  }), [userId, data, isLoading, blockHeight])

  return <ActiveLocksContext.Provider value={value}>{children}</ActiveLocksContext.Provider>
}

export function useActiveLocks() {
  const locks = useContext(ActiveLocksContext)
  if (!locks) throw new Error('useActiveLocks requires ActiveLocksProvider')
  return locks
}
