'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar"
import { Button } from "@/app/components/ui/button"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { EditProfileDialog } from "@/app/components/EditProfileDialog"
import { ProfileFeed } from "@/app/components/ProfileFeed" // Keep ProfileFeed here if it needs client interactivity or state
import { ScrollToTop } from "@/app/components/ScrollToTop"
import Image from 'next/image' // Import Image component
import { Copy, LogOut, Pencil, X } from "lucide-react"
import { useAuth } from '@/app/contexts/AuthContext'
import { useBapMedia } from '@/app/hooks/use-bap-media-src'
import { useToast } from '@/app/hooks/use-toast'
import { formatProfileDisplayName, isBapIdLikeUsername } from '@/app/lib/display-username'
import type { UpdateBapProfileResult } from '@/app/lib/brc100/update-bap-profile'
import type { Profile } from '@/types'

function useDelayedLoading(isLoading: boolean, delayMs = 120): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!isLoading) {
      setVisible(false)
      return
    }
    const timer = window.setTimeout(() => setVisible(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [isLoading, delayMs])

  return visible
}

interface UserProfileClientProps {
  profile: Profile;
}

export function UserProfileClient({ profile }: UserProfileClientProps) {
  const router = useRouter()
  const { user, logout } = useAuth()
  const { toast } = useToast()
  const [currentProfile, setCurrentProfile] = useState<Profile>(profile)
  const [isEditOpen, setIsEditOpen] = useState(false)

  useEffect(() => {
    setCurrentProfile((prev) =>
      prev.bap_id === profile.bap_id ? prev : profile
    )
  }, [profile])

  const isOwnProfile = Boolean(
    user?.bapId && currentProfile.bap_id && user.bapId === currentProfile.bap_id
  )

  // State for modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalImageUrl, setModalImageUrl] = useState<string | null>(null);
  const publishedName =
    currentProfile.username && !isBapIdLikeUsername(currentProfile.username, currentProfile.bap_id)
      ? currentProfile.username
      : null
  const fullUsername = publishedName || currentProfile.bap_id || 'Anonymous User'
  const shownUsername = formatProfileDisplayName(publishedName, {
    bapId: currentProfile.bap_id,
    fallback: fullUsername,
  })
  const coverMedia = useBapMedia(currentProfile.cover_url)
  const avatarMedia = useBapMedia(currentProfile.avatar_url)
  const coverUrl = coverMedia.status === 'loaded' ? coverMedia.src : null
  const avatarUrl = avatarMedia.status === 'loaded' ? avatarMedia.src : null
  const showCoverShimmer = useDelayedLoading(coverMedia.isLoading)
  const showAvatarShimmer = useDelayedLoading(avatarMedia.isLoading)

  const handleProfileUpdated = (result: UpdateBapProfileResult) => {
    setCurrentProfile((prev) => ({
      ...prev,
      username: result.username,
      description: result.description,
      avatar_url: result.avatar_url,
      cover_url: result.cover_url,
      updated_at: new Date().toISOString(),
    }))
    router.refresh()
  }

  const openModal = (imageUrl: string | null) => {
    if (imageUrl) {
      setModalImageUrl(imageUrl);
      setIsModalOpen(true);
    }
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setModalImageUrl(null);
  };

  // Allow closing the fullscreen image with the Escape key
  useEffect(() => {
    if (!isModalOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeModal();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen]);

  const joinDate = new Date(currentProfile.created_at);

  return (
    <div>
      <ScrollToTop />
      <h1 className="sr-only">{publishedName ? shownUsername : 'Profile'}</h1>

      {/* Separate Profile Info Card */}
      <LiquidGlassCard className="rounded-3xl pt-4 pb-3">
        {/* Cover Image */}
        <div className="px-4">
          <div
            aria-busy={coverMedia.isLoading}
            className={`vzn-liquid-glass-inset relative isolate z-0 w-full h-48 rounded-2xl overflow-hidden ${coverUrl ? 'cursor-pointer' : ''}`}
            style={{
              background:
                'linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(245,158,11,0.06) 50%, rgba(245,158,11,0.02) 100%)',
            }}
            onClick={() => openModal(coverUrl)}
          >
            <div
              aria-hidden="true"
              className={`vzn-media-shimmer pointer-events-none absolute inset-0 transition-opacity duration-300 ease-out ${
                showCoverShimmer ? 'vzn-media-shimmer-active opacity-100' : 'opacity-0'
              }`}
            />
            {coverMedia.isLoading ? (
              <span className="sr-only" role="status">
                Loading profile banner
              </span>
            ) : null}
            {coverUrl ? (
              <Image
                key={coverUrl}
                src={coverUrl}
                alt={`${shownUsername} profile banner`}
                fill
                unoptimized
                className={`object-cover ${
                  coverMedia.wasCached ? '' : 'vzn-media-reveal'
                }`}
              />
            ) : null}
          </div>
        </div>

        {/* Profile section */}
        <div className="px-6 sm:px-6">
          <div className="relative z-10 -mt-16">
            <div className="flex items-end justify-between gap-4">
              {/* Wrap Avatar interaction */}
              <div
                className={`inline-block group ${avatarUrl ? 'cursor-pointer' : ''}`}
                onClick={() => openModal(avatarUrl)}
              >
                <Avatar
                  aria-busy={avatarMedia.isLoading}
                  className="isolate h-32 w-32 ring-4 ring-white/80 dark:ring-black/60 bg-muted shadow-[0_12px_32px_-12px_rgba(245,158,11,0.35)] transition-transform group-hover:scale-[1.02]"
                >
                  <div
                    aria-hidden="true"
                    className={`vzn-media-shimmer pointer-events-none absolute inset-0 rounded-full transition-opacity duration-300 ease-out ${
                      showAvatarShimmer ? 'vzn-media-shimmer-active opacity-100' : 'opacity-0'
                    }`}
                  />
                  {avatarMedia.isLoading ? (
                    <span className="sr-only" role="status">
                      Loading profile avatar
                    </span>
                  ) : null}
                  {avatarUrl ? (
                    <AvatarImage
                      key={avatarUrl}
                      src={avatarUrl}
                      alt={currentProfile.username || 'User Avatar'}
                      className={`relative z-10 object-cover ${
                        avatarMedia.wasCached ? '' : 'vzn-media-reveal vzn-media-reveal-avatar'
                      }`}
                    />
                  ) : !avatarMedia.isLoading ? (
                    <AvatarImage
                      src="/default-avy.png"
                      alt="Default Avatar"
                      className={`relative z-10 object-cover ${
                        avatarMedia.status === 'error'
                          ? 'vzn-media-reveal vzn-media-reveal-avatar'
                          : ''
                      }`}
                    />
                  ) : null}
                  <AvatarFallback className="bg-transparent" />
                </Avatar>
              </div>

              {isOwnProfile ? (
                <div className="mb-2 flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditOpen(true)}
                    className="vzn-liquid-glass-btn gap-1.5 rounded-full font-sans font-semibold focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit Profile
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="Logout"
                    title="Logout"
                    onClick={async () => {
                      await logout()
                      router.push('/')
                    }}
                    className="vzn-liquid-glass-btn lg:hidden h-9 w-9 rounded-full focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground/85 hover:text-foreground"
                  >
                    <LogOut className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>

            {/* Username, Badge, and Join Date container */}
            <div className="mt-2">
              <div className="flex items-center gap-1.5">
                <div
                  className="font-nordwand text-lg font-bold tracking-tight"
                  title={fullUsername}
                >
                  {shownUsername}
                </div>
                {publishedName ? (
                  <Image
                    src="/icons/orange-verified.svg"
                    alt="Verified"
                    title="Verified"
                    width={16}
                    height={16}
                    className="inline-block align-middle"
                  />
                ) : null}
              </div>
              {currentProfile.bap_id ? (
                <button
                  type="button"
                  onClick={() => {
                    const bapId = currentProfile.bap_id
                    if (!bapId) return
                    void navigator.clipboard.writeText(bapId).then(() => {
                      toast({ description: 'BAP ID copied', duration: 1500 })
                    })
                  }}
                  title={`Copy BAP ID (${currentProfile.bap_id})`}
                  className="mt-1 inline-flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer"
                >
                  <span>
                    BAP {currentProfile.bap_id.slice(0, 8)}…{currentProfile.bap_id.slice(-4)}
                  </span>
                  <Copy className="h-3 w-3 opacity-70" />
                </button>
              ) : null}
              {currentProfile.description ? (
                <p className="mt-2 text-sm text-foreground/90 whitespace-pre-line">
                  {currentProfile.description}
                </p>
              ) : null}
              <div className="mt-3 pb-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                {`Joined ${joinDate.toLocaleDateString('en-US', {
                  month: 'long',
                  year: 'numeric'
                })}`}
              </div>
            </div>
          </div>
        </div>
      </LiquidGlassCard>

      {/* Floating Tabs + Rounded-top Feed */}
      <div className="max-w-2xl mx-auto">
        <ProfileFeed profile={currentProfile} />
      </div>

      {isOwnProfile ? (
        <EditProfileDialog
          open={isEditOpen}
          onOpenChange={setIsEditOpen}
          profile={currentProfile}
          onUpdated={handleProfileUpdated}
        />
      ) : null}

      {/* Image Modal */}
      {isModalOpen && modalImageUrl && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/90 p-4"
          onClick={closeModal} // Close modal when clicking the background
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen image view"
        >
          {/* Close Button */}
          <span className="absolute right-4 top-4 z-[111]">
            <button
              type="button"
              aria-label="Close fullscreen image view"
              className="vzn-liquid-glass-btn inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
              onClick={closeModal}
            >
              <X className="h-4 w-4" />
            </button>
          </span>

          {/* Image */}
          <Image
            key={modalImageUrl}
            src={modalImageUrl}
            alt="Fullscreen view"
            width={1920}
            height={1080}
            className="max-h-[95vh] w-auto max-w-[95vw] object-contain select-none"
            unoptimized
            priority
            onClick={(e) => e.stopPropagation()} // Prevent closing when clicking the image itself
          />
        </div>
      )}
    </div>
  );
}
