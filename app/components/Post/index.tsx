'use client'

import { useState, useEffect, memo, useMemo, useCallback, useRef } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'

import { useQueryClient } from '@tanstack/react-query'

// Hooks and Libs
import { useBSVPrice } from '@/app/hooks/use-bsv-price'
import { useToast } from "@/app/hooks/use-toast"
import { useWallet } from '@/app/hooks/use-wallet'
import { useAuth } from '@/app/contexts/AuthContext'

import type { PostProps } from './postTypes'

// Sub-Components
import { PostHeader } from './PostHeader'
import { PostContent } from './PostContent'
import { PostImage } from './PostImage'
import { PostActions } from './PostActions'

// Utilities
import { useBapMediaSrc } from '@/app/hooks/use-bap-media-src'
import { wocAddressUrl } from '@/app/lib/explorer'
import { appAvatarUrl } from '@/app/lib/overlay/app-avatar'
import { profilePath } from '@/app/lib/profile-path'
import { getPostMediaUrl } from '@/app/lib/post-image-utils'
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar";

const DynamicLockSheet = dynamic(
  () => import('./LockSheet').then((mod) => mod.LockSheet),
  { ssr: false }
)
const DynamicImageFullscreenDialog = dynamic(
  () => import('./ImageFullscreenDialog').then((mod) => mod.ImageFullscreenDialog),
  { ssr: false }
)
const DynamicAuthModal = dynamic(() => import('../layout/AuthModal'), {
  ssr: false,
})

export type { PostProps }

/**
 * `lockActions` pulls in the whole sCrypt stack (scrypt-ts, the compiled contract, bsv). Every
 * post in the feed used to carry that cost even though only a lock needs it, so the module is
 * loaded on demand and warmed as soon as the lock sheet opens — long before Confirm is pressed.
 */
let lockActionsModulePromise: Promise<typeof import('./lockActions')> | null = null

function loadLockActions() {
  if (!lockActionsModulePromise) {
    lockActionsModulePromise = import('./lockActions')
  }
  return lockActionsModulePromise
}

/**
 * The main Post component, orchestrating sub-components for header,
 * content, image, actions, and interactive sheets/dialogs.
 */
export const Post = memo(function Post({ post, blockHeight, onReplyAdded, showDivider = true, disableCommentSheet = false }: PostProps) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const { bsvPrice, isError: isPriceError } = useBSVPrice()
  const walletContext = useWallet()

  const { user } = useAuth()
  const router = useRouter()

  // State for Sheets/Dialogs visibility
  const [isLockSheetOpen, setIsLockSheetOpen] = useState(false)
  const [isLockSheetMounted, setIsLockSheetMounted] = useState(false)
  const [isImageFullscreen, setIsImageFullscreen] = useState(false)
  const [showAuthModal, setShowAuthModal] = useState(false)
  const lockSheetUnmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // State for Async Operations (Locking)
  const [isProcessing, setIsProcessing] = useState(false)
  const [progress, setProgress] = useState(0)

  // Reply count comes from post data (lazy loaded - full replies fetched only when CommentSheet opens)
  const replyCount = post.reply_count ?? 0;

  // --- Event Handlers ---

  const handleLockSheetOpenChange = useCallback((open: boolean) => {
    if (lockSheetUnmountTimerRef.current) {
      clearTimeout(lockSheetUnmountTimerRef.current)
      lockSheetUnmountTimerRef.current = null
    }

    if (open) {
      void loadLockActions().catch(() => {})
      setIsLockSheetMounted(true)
      setIsLockSheetOpen(true)
      return
    }

    setIsLockSheetOpen(false)
    lockSheetUnmountTimerRef.current = setTimeout(() => {
      setIsLockSheetMounted(false)
      lockSheetUnmountTimerRef.current = null
    }, 320)
  }, [])

  useEffect(() => {
    return () => {
      if (lockSheetUnmountTimerRef.current) {
        clearTimeout(lockSheetUnmountTimerRef.current)
      }
    }
  }, [])

  const handleConfirmLock = useCallback(
    async (satsToLock: number, blocksToLock: number) => {
      const { handleConfirmLockAction } = await loadLockActions()
      return handleConfirmLockAction({
        satsToLock,
        blocksToLock,
        post,
        blockHeight,
        queryClient,
        toast,
        walletContext,
        user,
        setIsProcessing,
        setProgress,
      });
    },
    [post, blockHeight, queryClient, toast, walletContext, user]
  ); 


   // --- Image Fullscreen Handling ---
   const attachedImageUrl = useMemo(() => {
    return getPostMediaUrl({
      txid: post.txid,
      content: post.content,
      hasImage: post.hasImage,
    });
  }, [post.txid, post.hasImage, post.content]);

  const handleImageClick = useCallback(() => {
    if (attachedImageUrl) {
      setIsImageFullscreen(true);
    }
  }, [attachedImageUrl]);

  const bapAvatarSrc = useBapMediaSrc(post.profile?.avatar_url)
  // Profile avatar wins; otherwise brand by BSocial app (twetch / treechat) before the default.
  const brandedAvatar = !bapAvatarSrc ? appAvatarUrl(post.app) : null
  const avatarSrc = bapAvatarSrc || brandedAvatar || '/default-avy.png'

  // --- Render ---
  return (
    <article className="font-post-sans">
      <div
        className={`relative flex gap-3 px-4 pt-3 pb-1${
          disableCommentSheet ? '' : ' vzn-post-row cursor-pointer'
        }${showDivider ? ' border-b border-border/60' : ''}`}
        onClick={disableCommentSheet ? undefined : () => router.push(`/tx/${post.txid}`)}
      >
        {/* Left: Avatar — self-start so the hit target is only the avatar,
            not the full post height (flex stretch would steal left-side clicks). */}
        <div 
          className={`flex-shrink-0 self-start${
            post.profile?.bap_id || post.app?.toLowerCase() === 'twetch' || post.author_address || post.wallet_address ? ' cursor-pointer' : ''
          }`}
          onClick={(e) => {
            e.stopPropagation();
            const path = profilePath({ bap_id: post.profile?.bap_id })
            if (path) {
              router.push(path)
              return;
            }
            // Twetch logo → their on-site tx page; other overlay posts → WOC address.
            if (post.app?.toLowerCase() === 'twetch') {
              window.open(`https://twetch.com/t/${post.txid}`, "_blank", "noopener,noreferrer");
              return;
            }
            const authorAddress = post.author_address || post.wallet_address;
            if (authorAddress) {
              window.open(wocAddressUrl(authorAddress), "_blank", "noopener,noreferrer");
            }
          }}
        >
          <Avatar className="h-10 w-10 ring-1 ring-border/60 bg-muted hover:ring-2 hover:ring-amber-400/50 transition-all" title={
            post.profile?.bap_id || post.user_id
              ? `View profile: ${post.profile?.username || ''}`
              : post.app?.toLowerCase() === 'twetch'
                ? 'View on Twetch'
                : (post.author_address || post.wallet_address)
                  ? 'View address on Whatsonchain'
                  : undefined
          }>
            <AvatarImage
              src={avatarSrc}
              alt={post.profile?.username || post.app || 'Avatar'}
              className={brandedAvatar ? 'object-cover' : undefined}
            />
            {!bapAvatarSrc && !brandedAvatar && (
              <AvatarImage
                src="/default-avy.png"
                alt="Default Avatar"
                className="absolute inset-0 transition-opacity duration-200 opacity-0 dark:opacity-100"
              />
            )}
            <AvatarFallback>{(post.profile?.username?.charAt(0) || 'U').toUpperCase()}</AvatarFallback>
          </Avatar>
        </div>

        {/* Right: Main column */}
        <div className="min-w-0 flex-1">
          <PostHeader post={post} currentBlockHeight={blockHeight} />
          <PostContent post={post} />
          <PostImage post={post} onImageClick={handleImageClick} />
          <PostActions
            post={post}
            replyCount={replyCount}
            blockHeight={blockHeight || 0}
            onShowComments={() => {
              if (disableCommentSheet) {
                const el = document.getElementById('inline-reply-textarea') as HTMLTextAreaElement | null
                if (el) {
                  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
                  el.focus()
                }
                return
              }
              router.push(`/tx/${post.txid}`)
            }}
            onShowLock={() => handleLockSheetOpenChange(true)}
          />
        </div>
      </div>

      {/* --- Sheets & Dialogs (Remain outside the flex layout) --- */}
      {/* Image Fullscreen Dialog */}
      {isImageFullscreen && (
        <DynamicImageFullscreenDialog
          isOpen={isImageFullscreen}
          onOpenChange={setIsImageFullscreen}
          imageUrl={attachedImageUrl}
        />
      )}

      {/* Lock Sheet */}
      {isLockSheetMounted && (
        <DynamicLockSheet
          isOpen={isLockSheetOpen}
          onOpenChange={handleLockSheetOpenChange}
          bsvPrice={bsvPrice}
          isPriceError={isPriceError}
          isLocking={isProcessing}
          progress={progress}
          creatorName={post.profiles?.username || post.profile?.username || null}
          creatorBapId={post.profiles?.bap_id || post.profile?.bap_id || null}
          creatorAvatarUrl={post.profiles?.avatar_url || post.profile?.avatar_url || null}
          creatorAddress={
            post.profiles?.payment_address ||
            post.profiles?.owner_address ||
            post.author_address ||
            post.wallet_address ||
            null
          }
          onConfirmLock={handleConfirmLock}
          onRequestLogin={() => setShowAuthModal(true)}
        />
      )}

      {showAuthModal && (
        <DynamicAuthModal open={showAuthModal} onOpenChange={setShowAuthModal} />
      )}

    </article>
  )
});

Post.displayName = 'Post';
