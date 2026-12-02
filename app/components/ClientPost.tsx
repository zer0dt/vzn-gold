'use client'

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { Post } from './Post/index'
import CommentSheet from './CommentSheet'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { useMinterStream } from '@/app/hooks/useMinterStream'
import {
  patchLockSummariesAcrossPostCaches,
  type HydratedPost,
  type LockLikeSummary,
} from '@/app/lib/posts'

interface ClientPostProps {
  post: HydratedPost
  showDivider?: boolean
}

export function ClientPost({ post }: ClientPostProps) {
  const { blockHeight } = useBlockHeightContext()
  const queryClient = useQueryClient()

  const handleNewMint = useCallback(() => {
    const params = new URLSearchParams({
      post: post.txid,
      summary: '1',
      refresh: '1',
    })
    if (blockHeight > 0) {
      params.set('tip', String(blockHeight))
    }
    void fetch(`/api/overlay/lock-likes?${params.toString()}`, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) return
        const payload = (await res.json()) as {
          summariesByPost?: Record<string, LockLikeSummary>
        }
        if (!payload.summariesByPost) return
        const changed = patchLockSummariesAcrossPostCaches(
          queryClient,
          payload.summariesByPost
        )
        for (const txid of changed) {
          void queryClient.invalidateQueries({ queryKey: ['lock-likes', txid] })
        }
      })
      .catch(() => {})
  }, [post.txid, blockHeight, queryClient])

  useMinterStream({ enabled: Boolean(post.txid), onMint: handleNewMint })

  return (
    <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card shadow-sm dark:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
      <Post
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
