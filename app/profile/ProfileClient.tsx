'use client'

import dynamic from 'next/dynamic'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { ArrowLeft, Check, Copy, Loader2, Pencil, X } from 'lucide-react'
import { CoverImageForm } from '@/app/components/CoverImageForm'
import { ProfileImageForm } from '@/app/components/ProfileImageForm'
import ProfileFeedClient from '@/app/components/ProfileFeedClient'
import { Input } from '@/app/components/ui/input'
import { toast } from '@/app/hooks/use-toast'
import { useWallet } from '@/app/hooks/use-wallet'
import {
  computeOwnBapId,
  saveBapProfile,
  toUsernameSlug,
} from '@/app/lib/brc100/bap-profile'
import { useBapMediaSrc } from '@/app/hooks/use-bap-media-src'
import { formatProfileDisplayName } from '@/app/lib/display-username'
import { profilePath } from '@/app/lib/profile-path'
import type { Profile } from '@/types'

const BackButton = dynamic(() => import('@/app/components/BackButton'), {
  loading: () => <div className="w-9 h-9" />,
})

const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{3,32}$/

type ProfileClientProps = {
  profile: Profile
  userId: string
  uploadCoverImage: (formData: FormData) => Promise<string>
  uploadAvatarImage: (formData: FormData) => Promise<string>
}

export default function ProfileClient({
  profile,
  userId,
  uploadCoverImage,
  uploadAvatarImage,
}: ProfileClientProps) {
  const router = useRouter()
  const { fetchProfileAddresses } = useWallet()
  const [isEditingUsername, setIsEditingUsername] = useState(false)
  const [usernameDraft, setUsernameDraft] = useState(profile.username || '')
  const [isSavingUsername, setIsSavingUsername] = useState(false)
  const [isSavingAvatar, setIsSavingAvatar] = useState(false)
  const [isSavingCover, setIsSavingCover] = useState(false)
  const [displayUsername, setDisplayUsername] = useState(profile.username)
  const [storedAvatarUrl, setStoredAvatarUrl] = useState(profile.avatar_url)
  const [storedCoverUrl, setStoredCoverUrl] = useState(profile.cover_url)
  const displayAvatarUrl = useBapMediaSrc(storedAvatarUrl)
  const displayCoverUrl = useBapMediaSrc(storedCoverUrl)
  const [bapId, setBapId] = useState(profile.bap_id ?? null)

  useEffect(() => {
    setDisplayUsername(profile.username)
    setStoredAvatarUrl(profile.avatar_url)
    setStoredCoverUrl(profile.cover_url)
    setBapId(profile.bap_id ?? null)
    if (!isEditingUsername) {
      setUsernameDraft(profile.username || '')
    }
  }, [
    profile.username,
    profile.avatar_url,
    profile.cover_url,
    profile.bap_id,
    isEditingUsername,
  ])

  useEffect(() => {
    if (bapId) return
    let cancelled = false
    void computeOwnBapId()
      .then((id) => {
        if (!cancelled) setBapId(id)
      })
      .catch(() => {
        /* wallet may not be connected yet */
      })
    return () => {
      cancelled = true
    }
  }, [bapId])

  const fullUsername =
    displayUsername || `User ${userId.substring(0, 6)}...`
  const shownUsername = formatProfileDisplayName(displayUsername, {
    bapId,
    fallback: fullUsername,
  })
  const publicPath = profilePath({
    bap_id: bapId,
    username: displayUsername,
    user_id: userId,
  })

  const handleCoverUpdate = async (formData: FormData) => {
    const file = formData.get('file')
    if (!(file instanceof File)) {
      throw new Error('Cover file is required')
    }
    setIsSavingCover(true)
    try {
      const result = await saveBapProfile({
        coverFile: file,
        uploadCoverFallback: async (coverFile) => {
          const fd = new FormData()
          fd.set('file', coverFile)
          fd.set('type', 'cover')
          return uploadCoverImage(fd)
        },
      })
      setBapId(result.bapId)
      if (result.cover_url) setStoredCoverUrl(result.cover_url)
      if (result.avatar_url) setStoredAvatarUrl(result.avatar_url)
      if (result.username) setDisplayUsername(result.username)
      await fetchProfileAddresses()
      router.refresh()
    } finally {
      setIsSavingCover(false)
    }
  }

  const handleAvatarUpdate = async (formData: FormData) => {
    const file = formData.get('file')
    if (!(file instanceof File)) {
      throw new Error('Avatar file is required')
    }
    setIsSavingAvatar(true)
    try {
      const result = await saveBapProfile({
        avatarFile: file,
        uploadAvatarFallback: async (avatarFile) => {
          const fd = new FormData()
          fd.set('file', avatarFile)
          fd.set('type', 'avatar')
          return uploadAvatarImage(fd)
        },
      })
      setBapId(result.bapId)
      if (result.avatar_url) setStoredAvatarUrl(result.avatar_url)
      if (result.username) setDisplayUsername(result.username)
      await fetchProfileAddresses()
      router.refresh()
    } finally {
      setIsSavingAvatar(false)
    }
  }

  const startEditingUsername = () => {
    setUsernameDraft(displayUsername || '')
    setIsEditingUsername(true)
  }

  const cancelEditingUsername = () => {
    setUsernameDraft(displayUsername || '')
    setIsEditingUsername(false)
  }

  const saveUsername = async () => {
    const next = usernameDraft.trim()
    if (!next) {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Username is required',
      })
      return
    }
    if (!USERNAME_PATTERN.test(next)) {
      toast({
        variant: 'destructive',
        title: 'Error',
        description:
          'Username must be 3–32 characters and use only letters, numbers, _ or -',
      })
      return
    }
    if (next === (displayUsername || '')) {
      setIsEditingUsername(false)
      return
    }

    try {
      setIsSavingUsername(true)
      const result = await saveBapProfile({ name: next })
      const slug = result.username || toUsernameSlug(next) || next
      setDisplayUsername(slug)
      setBapId(result.bapId)
      setIsEditingUsername(false)
      await fetchProfileAddresses()
      router.refresh()
      toast({
        title: 'Published',
        description: 'Username updated on-chain via BAP',
      })
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to update username'
      toast({
        variant: 'destructive',
        title: 'Error',
        description: message.includes('user-rejected')
          ? 'Wallet request was rejected'
          : message.includes('insufficient')
            ? 'Insufficient BSV for inscription fee'
            : message,
      })
    } finally {
      setIsSavingUsername(false)
    }
  }

  const copyBapId = async () => {
    if (!bapId) return
    try {
      await navigator.clipboard.writeText(bapId)
      toast({ title: 'Copied', description: 'BAP ID copied to clipboard' })
    } catch {
      toast({
        variant: 'destructive',
        title: 'Error',
        description: 'Could not copy BAP ID',
      })
    }
  }

  return (
    <div>
      <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4">
        <div className="flex items-center gap-3 mb-4">
          <BackButton>
            <ArrowLeft className="h-5 w-5" />
          </BackButton>
          <div className="flex-1 flex justify-between items-center">
            <h1
              className="font-vzn-headings text-2xl font-normal tracking-tight"
              title={fullUsername}
            >
              {shownUsername}
            </h1>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4">
        <div className="rounded-2xl overflow-hidden border border-border/60 backdrop-blur shadow-[0_0_0_1px_rgba(245,158,11,0.06)]">
          <CoverImageForm currentUrl={storedCoverUrl} action={handleCoverUpdate} />
          {isSavingCover ? (
            <p className="px-4 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-amber-600">
              Updating cover…
            </p>
          ) : null}
        </div>
      </div>

      <div className="max-w-2xl mx-auto">
        <div className="px-6 sm:px-6">
          <div className="relative -mt-16 pointer-events-none">
            <div className="inline-block pointer-events-auto">
              <ProfileImageForm
                type="avatar"
                currentUrl={storedAvatarUrl}
                action={handleAvatarUpdate}
                className="h-32 w-32 ring-4 ring-background shadow-[0_12px_32px_-12px_rgba(245,158,11,0.35)]"
              />
              {isSavingAvatar ? (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-amber-600">
                  Updating avatar…
                </p>
              ) : null}
            </div>

            <div className="mt-2 pointer-events-auto">
              {isEditingUsername ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={usernameDraft}
                    onChange={(e) => setUsernameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void saveUsername()
                      }
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        cancelEditingUsername()
                      }
                    }}
                    maxLength={32}
                    autoFocus
                    disabled={isSavingUsername}
                    placeholder="username"
                    className="h-9 max-w-[220px] font-vzn-headings text-base"
                    aria-label="Username"
                  />
                  <button
                    type="button"
                    onClick={() => void saveUsername()}
                    disabled={isSavingUsername}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-amber-300/60 bg-amber-500 text-black transition-colors hover:bg-amber-400 disabled:opacity-50"
                    aria-label="Save username"
                  >
                    {isSavingUsername ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={cancelEditingUsername}
                    disabled={isSavingUsername}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border/60 bg-background/80 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                    aria-label="Cancel username edit"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <div
                    className="font-vzn-headings text-lg font-normal tracking-tight"
                    title={fullUsername}
                  >
                    {shownUsername}
                  </div>
                  <Image
                    src="/icons/orange-verified.svg"
                    alt="Verified"
                    title="Verified"
                    width={16}
                    height={16}
                    className="inline-block align-middle"
                  />
                  <button
                    type="button"
                    onClick={startEditingUsername}
                    className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    aria-label="Edit username"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {bapId ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Link
                    href={`/bap/${bapId}`}
                    className="font-mono text-[11px] text-muted-foreground hover:text-foreground transition-colors"
                    title={bapId}
                  >
                    BAP {bapId.slice(0, 8)}…{bapId.slice(-4)}
                  </Link>
                  <button
                    type="button"
                    onClick={() => void copyBapId()}
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label="Copy BAP ID"
                  >
                    <Copy className="h-3 w-3" />
                  </button>
                  {publicPath ? (
                    <Link
                      href={publicPath}
                      className="font-mono text-[10px] uppercase tracking-[0.14em] text-amber-600 hover:text-amber-500"
                    >
                      Public profile
                    </Link>
                  ) : null}
                </div>
              ) : (
                <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  Save a username or avatar to publish your BAP identity
                </p>
              )}

              <div className="mt-1 pb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {`Joined ${new Date(profile.created_at).toLocaleDateString('en-US', {
                  month: 'long',
                  year: 'numeric',
                })}`}
              </div>
            </div>
          </div>
        </div>

        <ProfileFeedClient
          profile={{
            ...profile,
            username: displayUsername,
            avatar_url: displayAvatarUrl,
            cover_url: displayCoverUrl,
            bap_id: bapId,
          }}
        />
      </div>
    </div>
  )
}
