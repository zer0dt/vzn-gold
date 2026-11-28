import { useQuery } from '@tanstack/react-query'
import type { Like } from '@/types'

interface LikesResponse {
  likes: Like[]
  hasMore: boolean
  totalCount: number
  totalSatsLocked: number
}

interface UseLikesParams {
  userId: string | null
  tab: 'active' | 'unlockable' | 'spent'
  blockHeight: number
  enabled?: boolean
}

export function useLikes({ userId, tab, blockHeight, enabled = true }: UseLikesParams) {
  return useQuery<LikesResponse>({
    queryKey: ['likes', userId, tab, blockHeight],
    queryFn: async () => {
      if (!userId) {
        return {
          likes: [],
          hasMore: false,
          totalCount: 0,
          totalSatsLocked: 0,
        }
      }

      const params = new URLSearchParams({
        tab,
        block_height: blockHeight.toString(),
      })

      const response = await fetch(`/api/overlay/vault-locks?${params}`)

      if (!response.ok) {
        throw new Error('Failed to fetch vault locks')
      }

      return response.json()
    },
    enabled: enabled && !!userId && blockHeight > 0,
    staleTime: 1000 * 30,
    gcTime: 1000 * 60 * 5,
  })
}
