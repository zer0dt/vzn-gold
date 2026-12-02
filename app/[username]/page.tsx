import { Suspense } from 'react'
import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'

import { getProfileByUsername } from '@/app/lib/server-loaders/profiles'

export const dynamic = 'force-dynamic'

const isValidUsernameSegment = (username: string) => {
  return !username.includes('.')
}

/**
 * Legacy `/{username}` paths only resolve when the segment is a BAP id —
 * there is no separate username index. Prefer `/bap/{id}`.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>
}): Promise<Metadata> {
  const { username } = await params
  if (!isValidUsernameSegment(username)) {
    return {}
  }

  const profile = await getProfileByUsername(username)
  if (!profile?.bap_id) {
    return { title: 'Profile not found | VZN.GOLD' }
  }

  const profileName = profile.username || username
  const title = `${profileName}'s Profile | Bitcoin Social Media`
  const description = `View @${profileName}'s profile on VZN.GOLD — Bitcoin Social Media.`
  const fallbackImage =
    'https://fbx-public.s3.us-east-1.amazonaws.com/vzn-opengraph.png'
  const image = profile.cover_url || profile.avatar_url || fallbackImage
  const canonical = `https://vzn.gold/bap/${profile.bap_id}`

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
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

async function UserProfileRedirect({
  params,
}: {
  params: Promise<{ username: string }>
}): Promise<React.ReactNode> {
  const { username } = await params
  if (!isValidUsernameSegment(username)) {
    notFound()
  }

  const profile = await getProfileByUsername(username)
  if (!profile?.bap_id) {
    notFound()
  }

  redirect(`/bap/${profile.bap_id}`)
}

export default function UserProfilePage({
  params,
}: {
  params: Promise<{ username: string }>
}) {
  return (
    <Suspense fallback={null}>
      <UserProfileRedirect params={params} />
    </Suspense>
  )
}
