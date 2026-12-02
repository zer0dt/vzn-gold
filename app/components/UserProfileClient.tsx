'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar"
import { Button } from "@/app/components/ui/button"
import { EditProfileDialog } from "@/app/components/EditProfileDialog"
import { ProfileFeed } from "@/app/components/ProfileFeed" // Keep ProfileFeed here if it needs client interactivity or state
import { ScrollToTop } from "@/app/components/ScrollToTop"
import Image from 'next/image' // Import Image component
import { ArrowLeft, Pencil, X } from "lucide-react"
import dynamic from "next/dynamic"
import { useAuth } from '@/app/contexts/AuthContext'
import { useBapMediaSrc } from '@/app/hooks/use-bap-media-src'
import { formatProfileDisplayName, isBapIdLikeUsername } from '@/app/lib/display-username'
import type { UpdateBapProfileResult } from '@/app/lib/brc100/update-bap-profile'
import type { Profile } from '@/types'

// Import the BackButton as a client component
const BackButton = dynamic(() => import("@/app/components/BackButton"), {
  loading: () => <div className="w-9 h-9"></div>,
})

interface UserProfileClientProps {
  profile: Profile;
}

export function UserProfileClient({ profile }: UserProfileClientProps) {
  const router = useRouter()
  const { user } = useAuth()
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
  const coverUrl = useBapMediaSrc(currentProfile.cover_url)
  const avatarUrl = useBapMediaSrc(currentProfile.avatar_url)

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
      {/* Header with Back Button and Username */}
      <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4">
        <div className="flex items-center gap-3 mb-4">
          <BackButton>
            <ArrowLeft className="h-5 w-5" />
          </BackButton>
          <div className="flex-1 flex justify-between items-center">
            <h1
              className="font-nordwand text-2xl font-bold tracking-tight"
              title={fullUsername}
            >
              {publishedName ? shownUsername : 'Profile'}
            </h1>
          </div>
        </div>
      </div>

      {/* Separate Profile Info Card */}
      <div className="max-w-2xl mx-auto rounded-2xl border border-border/80 dark:border-border/70 bg-card shadow-sm dark:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.85)] overflow-hidden pt-4 pb-3">
        {/* Cover Image */}
        <div className="px-4">
          <div
            className={`relative w-full h-48 rounded-2xl overflow-hidden border border-border/60 backdrop-blur shadow-[0_0_0_1px_rgba(245,158,11,0.06)] ${coverUrl ? 'cursor-pointer' : ''}`}
            style={coverUrl ? {
              backgroundImage: `url(${coverUrl})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center'
            } : {
              background: 'linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(245,158,11,0.06) 50%, rgba(245,158,11,0.02) 100%)'
            }}
            onClick={() => openModal(coverUrl)}
          />
        </div>

        {/* Profile section */}
        <div className="px-6 sm:px-6">
          <div className="relative -mt-16">
             <div className="flex items-end justify-between gap-4">
               {/* Wrap Avatar interaction */}
               <div className="cursor-pointer inline-block group" onClick={() => openModal(avatarUrl)}>
                 <Avatar className="h-32 w-32 ring-4 ring-card bg-muted shadow-[0_12px_32px_-12px_rgba(245,158,11,0.35)] transition-transform group-hover:scale-[1.02]">
                   {avatarUrl ? (
                     <AvatarImage src={avatarUrl} alt={currentProfile.username || 'User Avatar'} />
                   ) : (
                     <>
                       <AvatarImage src="/default-avy.png" alt="Default Avatar" className="transition-opacity duration-200 dark:opacity-0" />
                       <AvatarImage src="/default-avy.png" alt="Default Avatar" className="absolute inset-0 transition-opacity duration-200 opacity-0 dark:opacity-100" />
                     </>
                   )}
                   <AvatarFallback className="bg-gray-200 dark:bg-gray-700 animate-pulse" />
                 </Avatar>
               </div>

               {isOwnProfile ? (
                 <Button
                   type="button"
                   variant="outline"
                   size="sm"
                   onClick={() => setIsEditOpen(true)}
                   className="mb-2 gap-1.5 rounded-full"
                 >
                   <Pencil className="h-3.5 w-3.5" />
                   Edit Profile
                 </Button>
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
                 <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                   BAP {currentProfile.bap_id.slice(0, 8)}…{currentProfile.bap_id.slice(-4)}
                 </div>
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
      </div>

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
          <button
            type="button"
            aria-label="Close fullscreen image view"
            className="absolute right-4 top-4 z-[111] rounded-full opacity-80 transition-opacity hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
            onClick={closeModal}
          >
            <X className="h-8 w-8 rounded-full bg-black/40 p-1 text-white" />
          </button>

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