import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { HydrationBoundary, QueryClient, dehydrate } from '@tanstack/react-query'
import { ArrowLeft, Loader2 } from 'lucide-react'

import BackButton from '@/app/components/BackButton'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { UserProfileClient } from '@/app/components/UserProfileClient'
import { getCachedBlockHeight } from '@/app/lib/block-height'
import type { ProfileFeedPage } from '@/app/lib/posts'
import { profileQueryKeys } from '@/app/lib/query-keys'
import { fetchBapOverlayProfilePage } from '@/app/lib/overlay/profile-feed'
import { getProfileByBapId } from '@/app/lib/server-loaders/profiles'

export const dynamic = 'force-dynamic'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ bapId: string }>
}): Promise<Metadata> {
  const { bapId } = await params
  const profile = await getProfileByBapId(bapId)
  if (!profile) {
    return { title: 'Profile not found | VZN.GOLD' }
  }

  const profileName = profile.username || `BAP ${bapId.slice(0, 8)}…`
  const title = `${profileName}'s Profile | Bitcoin Social Media`
  const description = `View ${profileName}'s profile on VZN.GOLD — Bitcoin Social Media.`
  const fallbackImage =
    'https://fbx-public.s3.us-east-1.amazonaws.com/vzn-opengraph.png'
  const image = profile.cover_url || profile.avatar_url || fallbackImage
  const url = `https://vzn.gold/bap/${bapId}`

  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      images: [{ url: image }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  }
}

async function BapProfileContent({
  params,
}: {
  params: Promise<{ bapId: string }>
}) {
  const { bapId } = await params
  const [profile, tipHeight] = await Promise.all([
    getProfileByBapId(bapId),
    getCachedBlockHeight().catch(() => 0),
  ])

  if (!profile) {
    notFound()
  }

  const queryClient = new QueryClient()
  const feedId = profile.bap_id || profile.user_id

  if (tipHeight > 0) {
    queryClient.setQueryData(['blockHeight'], tipHeight)
  }

  if (profile.bap_id) {
    await queryClient.prefetchInfiniteQuery({
      queryKey: profileQueryKeys.new(feedId),
      queryFn: ({ pageParam = 0 }) =>
        fetchBapOverlayProfilePage({
          bapId: profile.bap_id!,
          offset: pageParam as number,
          tipHeight: tipHeight > 0 ? tipHeight : undefined,
        }),
      initialPageParam: 0,
      getNextPageParam: (lastPage: ProfileFeedPage) => lastPage.nextPage,
    })
  }

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UserProfileClient profile={profile} />
    </HydrationBoundary>
  )
}

export default function BapProfilePage({
  params,
}: {
  params: Promise<{ bapId: string }>
}) {
  return (
    <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-8">
      {/* Header with Back Button */}
      <div className="flex items-center gap-3 mb-6">
        <BackButton>
          <ArrowLeft className="h-5 w-5" />
        </BackButton>
      </div>

      <Suspense
        fallback={
          <LiquidGlassCard interactive={false} className="rounded-3xl p-12">
            <div className="flex flex-col items-center justify-center min-h-[220px] gap-3">
              <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400" />
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
                Loading profile…
              </p>
            </div>
          </LiquidGlassCard>
        }
      >
        <BapProfileContent params={params} />
      </Suspense>
    </div>
  )
}
