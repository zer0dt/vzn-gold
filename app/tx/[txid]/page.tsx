import { Suspense, cache } from 'react'
import { HydrationBoundary, QueryClient, dehydrate } from '@tanstack/react-query'
import type { Metadata } from 'next'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import { fetchHydratedOverlayPostByTxid } from '@/app/lib/overlay/hydrate-post'
import { singlePostQueryKeys } from '@/app/lib/query-keys'

import { notFound } from 'next/navigation'
import BackButton from '@/app/components/BackButton'
import { PostSkeleton } from '@/app/components/PostSkeleton'
import { ClientPost } from '@/app/components/ClientPost'
import { ScrollToTop } from '@/app/components/ScrollToTop'
import { ArrowLeft } from 'lucide-react'
import TxPageTitle from './TxPageTitle'

export const dynamic = 'force-dynamic'

const getPostData = cache(async (txid: string) => {
  const tipHeight = await getCachedBlockHeight().catch(() => 0)
  return fetchHydratedOverlayPostByTxid(txid, {
    tipHeight: tipHeight > 0 ? tipHeight : undefined,
  }).catch(() => null)
})

// Generate metadata for SEO
export async function generateMetadata(
  { params }: { params: Promise<{ txid: string }> }
): Promise<Metadata> {
  const { txid } = await params
  const post = await getPostData(txid)
  
  if (!post) return { title: 'Post not found' }
  
  // Match display name logic used in PostHeader / normalizePostRow
  const authorAddress = post.author_address || post.wallet_address
  const username =
    post.profile?.username ||
    (authorAddress
      ? `${authorAddress.slice(0, 6)}…${authorAddress.slice(-4)}`
      : null) ||
    (post.user_id ? `User ${post.user_id.substring(0, 6)}...` : 'Anonymous')
  const contentSnippet =
    (post.content?.substring(0, 150) ?? '') + ((post.content?.length ?? 0) > 150 ? '...' : '')
  
  // Lock totals come from the overlay index on the client; metadata stays light.
  const satoshiText = 'Locked sats on VZN.gold'
  const lockedSats = 0
  
  return {
    title: `${username}'s post - ${satoshiText}`,
    description: contentSnippet,
    openGraph: {
      title: `${username}'s post - ${satoshiText}`,
      description: contentSnippet,
      type: 'article',
    },
    twitter: {
      card: 'summary_large_image',
      title: `${username}'s post - ${satoshiText}`,
      description: contentSnippet,
    },
    other: {
      'article:satoshis': lockedSats.toString(),
      'article:hasLocks': lockedSats > 0 ? 'true' : 'false',
    },
  }
}

// Update the PostWithData component
async function PostWithData({ params }: { params: Promise<{ txid: string }> }) {
  const { txid } = await params
  const queryClient = new QueryClient()
  const post = await getPostData(txid)
  
  if (!post) {
    notFound()
  }

  queryClient.setQueryData(singlePostQueryKeys.byTxid(txid), post)
  
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto">
      <ScrollToTop />
      {/* Header with Back Button */}
      <div className="flex items-center gap-3 mb-4 px-4">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
        <div className="flex-1 flex justify-between items-center">
          <TxPageTitle txid={txid} />
        </div>
      </div>

      <Suspense fallback={
        <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card shadow-sm dark:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
          <PostSkeleton />
        </div>
      }>
        <HydrationBoundary state={dehydrate(queryClient)}>
          <ClientPost post={post} showDivider={false} />
        </HydrationBoundary>
      </Suspense>
    </div>
  )
}

// Loading skeleton that matches the new layout
function TxPageSkeleton() {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto">
      {/* Header skeleton */}
      <div className="flex items-center gap-3 mb-4 px-4">
        <div className="w-9 h-9 rounded-full bg-muted animate-pulse"></div>
        <div className="h-7 w-28 bg-muted rounded animate-pulse"></div>
      </div>
      
      <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card shadow-sm dark:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.85)] overflow-hidden">
        <PostSkeleton />
      </div>
    </div>
  )
}

// Main page component (server)
export default function PostPage({ params }: { params: Promise<{ txid: string }> }) {
  return (
    <Suspense fallback={<TxPageSkeleton />}>
      <PostWithData params={params} />
    </Suspense>
  )
}
