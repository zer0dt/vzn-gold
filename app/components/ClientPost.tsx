'use client'

import { useCallback } from 'react'
import dynamic from 'next/dynamic'
import { useQueryClient } from '@tanstack/react-query'

import { PostSkeleton } from './PostSkeleton'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import type { HydratedPost } from '@/app/lib/posts'

const DynamicPost = dynamic<{ post: HydratedPost; blockHeight: number }>(
  () => import('./Post/index').then((mod) => mod.Post),
  { loading: () => <PostSkeleton /> }
)

interface ClientPostProps {
  post: HydratedPost
}

export function ClientPost({ post }: ClientPostProps) {
  const { blockHeight } = useBlockHeightContext()
  const queryClient = useQueryClient()

  const handleNewMint = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['lock-likes', post.txid] })
  }, [post.txid, queryClient])

  useMinterStream({ enabled: Boolean(post.txid), onMint: handleNewMint })

  return <DynamicPost post={post} blockHeight={blockHeight} />
}
