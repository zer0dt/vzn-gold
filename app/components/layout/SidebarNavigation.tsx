'use client'

import { useState, useRef } from "react"
import { Activity, Wallet as WalletIcon, Loader2, Trophy } from "lucide-react"
import { Button } from "@/app/components/ui/button"
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card"
import { usePathname, useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import Link from "next/link"
import PostSheet from "@/app/components/PostSheet"
import { useAuth } from '@/app/contexts/AuthContext'
import { useBlockHeightContext } from '@/app/contexts/BlockHeightContext'
import { useWallet } from '@/app/hooks/use-wallet'
import { useLikes } from '@/app/hooks/use-likes'
import { useToast } from "@/app/hooks/use-toast"
import { profilePath } from "@/app/lib/profile-path"

const ProfileBadge = dynamic(() => import("./ProfileBadge"), {
  ssr: false,
  loading: () => (
    <div className="px-0.5 pt-0.5 pb-1 mb-2">
      <div className="flex justify-center">
        <div className="vzn-liquid-glass-btn inline-flex items-center gap-3 rounded-full pl-2.5 pr-5 py-2 animate-pulse">
          <div className="w-11 h-11 rounded-full bg-muted shrink-0" />
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5">
              <div className="w-24 h-4 rounded bg-muted" />
              <div className="w-4 h-4 rounded-full bg-muted" />
            </div>
            <div className="w-20 h-3 rounded bg-muted/80" />
          </div>
        </div>
      </div>
    </div>
  ),
})


export default function SidebarNavigation() {
  const [showPostSheet, setShowPostSheet] = useState(false);
  const { user, isLoading: isAuthLoading } = useAuth();
  const { blockHeight } = useBlockHeightContext();
  const { data: activeLikesData, isLoading: isLoadingLockedSats } = useLikes({
    userId: user?.id ?? null,
    tab: 'active',
    blockHeight,
    enabled: Boolean(user && blockHeight > 0),
  });
  const {
    isWalletInitialized,
    ownerAddress,
    walletAddress,
    profileOwnerAddress,
    profilePaymentAddress,
    profileUsername,
    profileAvatarUrl,
    isFetchingProfile,
    mintReadyUtxoCount,
  } = useWallet();
  const { toast } = useToast();
  const postButtonRef = useRef<HTMLButtonElement>(null);

  const router = useRouter()
  const pathname = usePathname()
  const isBasketActive = pathname?.startsWith('/basket')
  const isLeaderboardActive = pathname === '/leaderboard'
  const isPulseActive = pathname === '/pulse'
  const ownProfileHref = user ? (profilePath({ bap_id: user.bapId }) ?? '/profile') : null
  const isProfileActive = Boolean(
    ownProfileHref && (pathname === ownProfileHref || pathname === '/profile')
  )

  let badgeColor = '';
  if (!isAuthLoading && user && !isFetchingProfile) { // Ensure user is logged in and profile is loaded
    if (!profileOwnerAddress) { // Case 1: Profile has NO linked addresses
      badgeColor = 'red'; // Needs setup
    } else { // Case 2: Profile HAS linked addresses
      const localWalletMatchesProfile = 
        isWalletInitialized && 
        ownerAddress === profileOwnerAddress && 
        walletAddress === profilePaymentAddress;

      if (localWalletMatchesProfile) { // Subcase 2a: Local wallet is initialized and matches profile
        badgeColor = 'green'; // Ready
      } else { // Subcase 2b: Local wallet is not initialized or doesn't match profile
        badgeColor = 'red'; // Needs unlock/sync
      }
    }
  }

  const handlePostSheetClose = () => {
    setShowPostSheet(false);
    setTimeout(() => {
      postButtonRef.current?.focus();
    }, 50);
  };

  return (
    <>
      <nav className="sticky top-28 max-h-[calc(100vh-8rem)] overflow-y-auto pb-12">
        <LiquidGlassCard data-gold-drip-obstacle="true" className="rounded-3xl p-3.5">
          <div className="space-y-2.5">
            {/* User Profile Section - Render based on context user and loading state */}
            {user && (
              <ProfileBadge
                isAuthLoading={isAuthLoading}
                isFetchingProfile={isFetchingProfile}
                profileUsername={profileUsername}
                profileAvatarUrl={profileAvatarUrl}
                fallbackUsername={user.bapId || user.ownerAddress}
                lockedSats={activeLikesData?.totalSatsLocked ?? null}
                isLoadingLockedSats={blockHeight <= 0 || isLoadingLockedSats}
                isActive={isProfileActive}
                onNavigateProfile={() =>
                  router.push(ownProfileHref ?? '/profile')
                }
              />
            )}

            {/* Wallet Button - Conditionally render if user is authenticated */}
            {!isAuthLoading && user && (
              <Button
                variant="ghost"
                aria-label={
                  mintReadyUtxoCount !== null
                    ? `Basket (${mintReadyUtxoCount} mint-ready UTXO${mintReadyUtxoCount === 1 ? '' : 's'})`
                    : 'Basket'
                }
                title={
                  mintReadyUtxoCount !== null
                    ? `Basket · ${mintReadyUtxoCount} mint-ready`
                    : 'Basket'
                }
                className={`w-full h-11 justify-start group relative rounded-full transition-all duration-200 [&_svg]:size-[22px] ${
                  isBasketActive
                    ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active text-foreground hover:text-foreground font-semibold'
                    : 'border border-transparent hover:bg-white/35 dark:hover:bg-white/[0.06] hover:text-foreground'
                }`}
                onClick={() => router.push('/basket')}
              >
                <span className="relative inline-flex mr-3">
                  {isFetchingProfile ? (
                    <Loader2 className="h-[22px] w-[22px] animate-spin" />
                  ) : (
                    <>
                      <WalletIcon className={`h-[22px] w-[22px] ${isBasketActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                      {mintReadyUtxoCount !== null && (
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute -top-1.5 -right-2 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-bold leading-none tabular-nums shadow-sm ring-1 ring-background/80 ${
                            mintReadyUtxoCount > 0
                              ? 'bg-amber-500 text-zinc-950 dark:bg-amber-400 dark:text-zinc-950'
                              : 'bg-zinc-500/85 text-white dark:bg-zinc-600/90 dark:text-zinc-100'
                          }`}
                        >
                          {mintReadyUtxoCount > 99 ? '99+' : mintReadyUtxoCount}
                        </span>
                      )}
                    </>
                  )}
                </span>
                <span className="text-base font-sans">Basket</span>
              </Button>
            )}

            {/* Leaderboard Button - Always visible */}
            <Button
              variant="ghost"
              className={`w-full h-11 justify-start group rounded-full transition-all duration-200 [&_svg]:size-[22px] ${
                isLeaderboardActive
                  ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active text-foreground hover:text-foreground font-semibold'
                  : 'border border-transparent hover:bg-white/35 dark:hover:bg-white/[0.06] hover:text-foreground'
              }`}
              onClick={() => router.push('/leaderboard')}
            >
              <Trophy className={`mr-3 h-[22px] w-[22px] ${isLeaderboardActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
              <span className="text-base font-sans">Leaderboard</span>
            </Button>

            {/* VZN Pulse Button - Always visible */}
            <Button
              variant="ghost"
              className={`w-full h-11 justify-start group rounded-full transition-all duration-200 [&_svg]:size-[22px] ${
                isPulseActive
                  ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active text-foreground hover:text-foreground font-semibold'
                  : 'border border-transparent hover:bg-white/35 dark:hover:bg-white/[0.06] hover:text-foreground'
              }`}
              onClick={() => router.push('/pulse')}
            >
              <Activity className={`mr-3 h-[22px] w-[22px] ${isPulseActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
              <span className="text-base font-sans">Pulse</span>
            </Button>

            {/* Post Button - Always visible */}
            <div className="px-1 pt-3">
              <Button
                ref={postButtonRef}
                variant="outline"
                onClick={() => {
                  if (user) {
                    if (badgeColor === 'green') {
                      setShowPostSheet(true);
                    } else {
                      toast({
                        title: "Basket Required",
                        description: "Posting is free, but connect a wallet to sign your posts",
                        variant: "default",
                      });
                    }
                  } else {
                    toast({
                      title: "BRC-100 Required",
                      description: "Please connect your wallet to post",
                      variant: "default",
                    });
                  }
                }}
                className="vzn-liquid-glass-btn w-full rounded-full py-3 text-base font-semibold font-sans flex items-center justify-center focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
              >
                Post
              </Button>
            </div>

            <div className="pt-3 mt-2 border-t border-foreground/[0.07] dark:border-white/[0.08] text-center text-[11px] text-muted-foreground/80">
              <Link href="/terms" className="hover:text-foreground transition-colors">
                Terms
              </Link>
              <span className="px-1.5">·</span>
              <Link href="/privacy" className="hover:text-foreground transition-colors">
                Privacy
              </Link>
            </div>
          </div>
        </LiquidGlassCard>
      </nav>

      <PostSheet 
        isOpen={showPostSheet} 
        onClose={handlePostSheetClose} 
      />
    </>
  )
} 