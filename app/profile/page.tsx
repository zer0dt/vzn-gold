import { getSessionUser } from '@/app/lib/auth/session'
import { createServiceRoleClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import type { Profile } from '@/types'
import ProfileClient from './ProfileClient'

export default async function ProfilePage() {
  const session = await getSessionUser()

  if (!session) {
    redirect('/login')
  }

  const supabase = createServiceRoleClient()
  const { data: profile, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('user_id', session.id)
    .maybeSingle()

  if (error || !profile) {
    redirect('/login')
  }

  return (
    <ProfileClient
      profile={profile as Profile}
      userId={session.id}
      uploadCoverImage={uploadCoverImage}
      uploadAvatarImage={uploadAvatarImage}
    />
  )
}

async function uploadAvatarImage(formData: FormData): Promise<string> {
  'use server'

  const session = await getSessionUser()
  if (!session) {
    throw new Error('Not authenticated')
  }

  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) {
    throw new Error('Avatar image file is required')
  }

  const supabase = createServiceRoleClient()
  const fileExt = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const fileName = `avatar-${Date.now()}.${fileExt}`
  const filePath = `${session.id}/${fileName}`

  const { error: uploadError } = await supabase.storage
    .from('profile-images')
    .upload(filePath, file, { upsert: true, contentType: file.type || undefined })

  if (uploadError) {
    throw new Error(uploadError.message)
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from('profile-images').getPublicUrl(filePath)

  return publicUrl
}

/** Storage-only fallback when on-chain cover inscribe fails. Returns public HTTPS URL. */
async function uploadCoverImage(formData: FormData): Promise<string> {
  'use server'

  const session = await getSessionUser()
  if (!session) {
    throw new Error('Not authenticated')
  }

  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) {
    throw new Error('Cover image file is required')
  }

  const supabase = createServiceRoleClient()
  const fileExt = file.name.split('.').pop()?.toLowerCase() || 'jpg'
  const fileName = `cover-${Date.now()}.${fileExt}`
  const filePath = `${session.id}/${fileName}`

  const { error: uploadError } = await supabase.storage
    .from('profile-images')
    .upload(filePath, file, { upsert: true, contentType: file.type || undefined })

  if (uploadError) {
    throw new Error(uploadError.message)
  }

  const {
    data: { publicUrl },
  } = supabase.storage.from('profile-images').getPublicUrl(filePath)

  revalidatePath('/profile')
  if (session.bapId) {
    revalidatePath(`/bap/${session.bapId}`)
  }

  return publicUrl
}
