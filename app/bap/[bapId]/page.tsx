import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { HydrationBoundary, QueryClient, dehydrate } from '@tanstack/react-query'

import { UserProfileClient } from '@/app/components/UserProfileClient'
import { profileQueryKeys } from '@/app/lib/query-keys'
import { getProfileByBapId } from '@/app/lib/server-loaders/profiles'
import { fetchProfileFeedPage } from '@/app/lib/supabase/posts'
import { createClient } from '@/utils/supabase/server'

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

export default async function BapProfilePage({
  params,
}: {
  params: Promise<{ bapId: string }>
}) {
  const { bapId } = await params
  const profile = await getProfileByBapId(bapId)

  if (!profile) {
    notFound()
  }

  const queryClient = new QueryClient()
  const supabase = await createClient()

  await queryClient.prefetchInfiniteQuery({
    queryKey: profileQueryKeys.new(profile.user_id),
    queryFn: ({ pageParam = 0 }) =>
      fetchProfileFeedPage(supabase, {
        tab: 'new',
        profileUserId: profile.user_id,
        blockHeight: 0,
        page: pageParam as number,
      }),
    initialPageParam: 0,
    getNextPageParam: (
      lastPage: Awaited<ReturnType<typeof fetchProfileFeedPage>>
    ) => lastPage.nextPage,
  })

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <UserProfileClient profile={profile} />
    </HydrationBoundary>
  )
}
