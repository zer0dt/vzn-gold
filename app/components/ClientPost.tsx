'use client'

import { useCallback, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { singlePostQueryKeys } from '@/app/lib/query-keys'

import { Post } from './Post/index'
import CommentSheet from './CommentSheet'
import { LiquidGlassCard } from './ui/liquid-glass-card'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { formatProfileDisplayName } from '@/app/lib/display-username'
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

export function ClientPost({ post: initialPost }: ClientPostProps) {
  const { blockHeight } = useBlockHeightContext()
  const queryClient = useQueryClient()
  const mintSummarySeqRef = useRef(0)

  const { data: livePost } = useQuery<HydratedPost | null>({
    queryKey: singlePostQueryKeys.byTxid(initialPost.txid),
    queryFn: () => initialPost,
    initialData: initialPost,
    staleTime: Infinity,
    enabled: false,
  })
  const post = livePost ?? initialPost

  const handleNewMint = useCallback(() => {
    const seq = ++mintSummarySeqRef.current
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
        if (!res.ok || seq !== mintSummarySeqRef.current) return
        const payload = (await res.json()) as {
          summariesByPost?: Record<string, LockLikeSummary>
        }
        if (!payload.summariesByPost || seq !== mintSummarySeqRef.current) return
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

  const ownerUsername = formatProfileDisplayName(post.profile?.username, {
    bapId: post.profile?.bap_id,
    fallback: '',
  })

  return (
    <LiquidGlassCard interactive={false} className="rounded-none">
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
        ownerUsername={ownerUsername || null}
      />
    </LiquidGlassCard>
  )
}
