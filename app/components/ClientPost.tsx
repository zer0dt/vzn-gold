'use client'

import { useCallback } from 'react'
import dynamic from 'next/dynamic'
import { useQueryClient } from '@tanstack/react-query'

import { PostSkeleton } from './PostSkeleton'
import CommentSheet from './CommentSheet'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import type { HydratedPost } from '@/app/lib/posts'

const DynamicPost = dynamic<{
  post: HydratedPost
  blockHeight: number
  showDivider?: boolean
  disableCommentSheet?: boolean
}>(
  () => import('./Post/index').then((mod) => mod.Post),
  { loading: () => <PostSkeleton /> }
)

interface ClientPostProps {
  post: HydratedPost
  showDivider?: boolean
}

export function ClientPost({ post, showDivider = false }: ClientPostProps) {
  const { blockHeight } = useBlockHeightContext()
  const queryClient = useQueryClient()

  const handleNewMint = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['lock-likes', post.txid] })
  }, [post.txid, queryClient])

  useMinterStream({ enabled: Boolean(post.txid), onMint: handleNewMint })

  return (
    <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card shadow-sm dark:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
      <DynamicPost
        post={post}
        blockHeight={blockHeight}
        showDivider={false}
        disableCommentSheet
      />

      <CommentSheet
        inline
        isOpen
        onClose={() => {}}
        postTxid={post.txid}
        ownerUserId={post.user_id ?? ''}
        ownerBapId={post.profile?.bap_id}
      />
    </div>
  )
}
