'use client'

import { useEffect, useRef, useState } from "react"
import { Camera, Wallet, Newspaper, Loader2, Trophy, LogOut } from "lucide-react"
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Button } from "@/app/components/ui/button"
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar"
import { ModeToggle } from '@/app/components/ui/mode-toggle'
import PostSheet from "@/app/components/PostSheet"
import LoginButton from './LoginButton'
import AuthModal from './AuthModal'
import { useAuth } from '@/app/contexts/AuthContext'
import { useBlockHeightContext } from "@/app/contexts/BlockHeightContext"
import { useWallet } from '@/app/hooks/use-wallet'
import { useBSVPrice } from "@/app/hooks/use-bsv-price"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator
} from "@/app/components/ui/dropdown-menu"
import { formatCompactSupply } from "@/app/lib/formatCompactSupply"
import { profilePath } from "@/app/lib/profile-path"
import { formatTokenTicker } from "@/app/lib/formatTokenTicker"
import { VznGoldBarLogo } from "@/app/components/layout/VznGoldBarLogo"
import { useNetworkStats } from "@/app/hooks/use-network-stats"

export default function FloatingProfileButton() {
  const { user, logout, isLoading: isAuthLoading } = useAuth();
  const { blockHeight } = useBlockHeightContext();
  const { bsvPrice, isLoading: isPriceLoading } = useBSVPrice();
  const router = useRouter()
  const pathname = usePathname()
  const modeToggleRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [showPostSheet, setShowPostSheet] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [isAnyAuthModalOpen, setIsAnyAuthModalOpen] = useState(false);

  const { data: networkStats, isLoading: isNetworkStatsLoading } = useNetworkStats({
    enabled: isMenuOpen,
  });
  const tokenTicker =
    networkStats && !isNetworkStatsLoading ? formatTokenTicker(networkStats.symbol) : '';

  const {
    isWalletInitialized,
    ownerAddress,
    walletAddress,
    profileOwnerAddress,
    profilePaymentAddress,
    profileAvatarUrl,
    isFetchingProfile,
  } = useWallet();

  const handlePostSheetClose = () => {
    setShowPostSheet(false);
    setTimeout(() => {
      triggerRef.current?.focus();
    }, 50);
  }

  const handleLogout = async () => {
    setIsMenuOpen(false);
    await logout();

    if (pathname === '/profile' || pathname === '/basket') {
      router.push('/');
    }
  };

  useEffect(() => {
    const syncAuthModalVisibility = () => {
      setIsAnyAuthModalOpen(document.body.dataset.authModalOpen === 'true');
    };

    syncAuthModalVisibility();
    window.addEventListener('auth-modal-visibility-change', syncAuthModalVisibility);

    return () => {
      window.removeEventListener('auth-modal-visibility-change', syncAuthModalVisibility);
    };
  }, []);

  useEffect(() => {
    if (isAnyAuthModalOpen) {
      setIsMenuOpen(false);
    }
  }, [isAnyAuthModalOpen]);

  let badgeColor = '';

  if (isAuthLoading) {
    badgeColor = '';
  } else if (!user) {
    badgeColor = 'red';
  } else if (isFetchingProfile) {
    badgeColor = '';
  } else {
    if (!profileOwnerAddress) {
      badgeColor = 'red';
    } else {
      const localWalletMatchesProfile =
        isWalletInitialized &&
        ownerAddress === profileOwnerAddress &&
        walletAddress === profilePaymentAddress;

      if (localWalletMatchesProfile) {
        badgeColor = 'green';
      } else {
        badgeColor = 'red';
      }
    }
  }

  const ownProfileHref = user ? profilePath({ bap_id: user.bapId }) : null;
  const isFeedActive = pathname === '/';
  const isProfileActive =
    pathname === '/profile' ||
    Boolean(ownProfileHref && pathname === ownProfileHref);
  const isBasketActive = Boolean(pathname?.startsWith('/basket'));
  const isLeaderboardActive = pathname === '/leaderboard';

  const navItemClass = (active: boolean) =>
    `rounded-full px-3 py-2 cursor-pointer transition-all duration-200 ${
      active
        ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active font-semibold text-foreground focus:text-foreground'
        : 'text-foreground/90 hover:bg-foreground/[0.06] hover:text-foreground focus:bg-foreground/[0.06] focus:text-foreground dark:text-foreground/85 dark:hover:bg-white/10 dark:focus:bg-white/10'
    }`;

  return (
    <>
      {!isAnyAuthModalOpen && (
        <DropdownMenu
          open={isMenuOpen}
          onOpenChange={setIsMenuOpen}
        >
          <DropdownMenuTrigger asChild>
            <Button
              ref={triggerRef}
              variant="ghost"
              size="icon"
              className="relative z-[100] h-16 w-16 rounded-full p-0 hover:bg-transparent focus:outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 transition-transform active:scale-95"
              aria-label="Open navigation menu"
            >
              <span className="vzn-liquid-glass-btn flex h-full w-full items-center justify-center rounded-full p-[2.5px]">
                <Avatar
                  className="h-full w-full ring-1 ring-white/60 dark:ring-white/15 bg-muted"
                >
                  {profileAvatarUrl ? (
                    <AvatarImage src={profileAvatarUrl} alt="Profile Avatar" />
                  ) : (
                    <>
                      <AvatarImage src="/default-avy.png" alt="Default Avatar" className="transition-opacity duration-200 dark:opacity-0" />
                      <AvatarImage src="/default-avy.png" alt="Default Avatar" className="absolute inset-0 transition-opacity duration-200 opacity-0 dark:opacity-100" />
                    </>
                  )}
                  <AvatarFallback className="bg-gray-200 dark:bg-gray-700 animate-pulse" />
                </Avatar>
              </span>
              {/* Notification Badge */}
              {badgeColor && (
                <span
                  className={`pointer-events-none absolute -top-0.5 -right-0.5 z-10 h-4 w-4 rounded-full border-2 border-background ${badgeColor === 'red' ? 'bg-red-500 shadow-[0_0_10px_2px_rgba(239,68,68,0.5)]' : 'bg-emerald-500 shadow-[0_0_10px_2px_rgba(16,185,129,0.5)]'} ${badgeColor === 'green' ? 'animate-pulse' : ''}`}
                  title={
                    !user ? 'Please log in' :
                    badgeColor === 'red' ? 'Basket needs attention' :
                    'Basket connected'
                  }
                />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            liquidGlass
            align="end"
            side="top"
            className="vzn-liquid-glass-menu w-64 mb-2 p-2.5 max-h-[calc(var(--radix-dropdown-menu-content-available-height)-8px)] overflow-y-auto"
            collisionPadding={16}
            style={{ zIndex: 105 }}
            sideOffset={10}
            onCloseAutoFocus={(e) => e.preventDefault()}
          >
            <div className="flex justify-center items-center py-2">
              <VznGoldBarLogo className="h-11 w-auto" />
            </div>

            <div className="vzn-liquid-glass-inset my-1.5 rounded-2xl px-3 py-2.5">
              <div className="space-y-1.5 pb-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500/70 shadow-[0_0_8px_rgba(16,185,129,0.45)] animate-pulse" />
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground whitespace-nowrap">Block Height</span>
                  </div>
                  {blockHeight ? (
                    <span className="font-mono tabular-nums text-xs text-foreground/90 whitespace-nowrap">
                      {blockHeight.toLocaleString()}
                    </span>
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500/80" />
                  )}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-400/80 shadow-[0_0_8px_rgba(245,158,11,0.55)] animate-pulse" />
                    <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground whitespace-nowrap">sat price</span>
                  </div>
                  {!isPriceLoading && bsvPrice ? (
                    <span className="font-mono tabular-nums text-xs text-foreground/90 whitespace-nowrap">
                      ${(bsvPrice / 100000000).toFixed(8)}
                    </span>
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500/80" />
                  )}
                </div>
              </div>
              <div className="border-t border-foreground/10 dark:border-white/10 pb-2" />
              {isNetworkStatsLoading || networkStats === null ? (
                <div className="flex h-10 items-center justify-center">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500/80" />
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="inline-block h-1.5 w-1.5 rounded-full bg-orange-500/80 shadow-[0_0_8px_rgba(249,115,22,0.55)] animate-pulse" />
                      <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground whitespace-nowrap">Minted Supply</span>
                    </div>
                    <span className="font-mono tabular-nums text-xs text-foreground/90 whitespace-nowrap">
                      {networkStats.mintedPercentage.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-foreground/10 dark:bg-white/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_10px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-500"
                      style={{ width: `${Math.min(networkStats.mintedPercentage, 100)}%` }}
                    />
                  </div>
                  <div
                    className="mt-1 text-right font-mono tabular-nums text-xs text-foreground/90 whitespace-nowrap"
                  >
                    {formatCompactSupply(networkStats.mintedTokens)} /{' '}
                    {formatCompactSupply(networkStats.totalTokens)}
                    {tokenTicker ? ` ${tokenTicker}` : ''}
                  </div>
                </>
              )}
            </div>

            <div className="mt-2 space-y-1">
              <DropdownMenuItem
                onClick={() => router.push('/')}
                className={navItemClass(isFeedActive)}
              >
                <Newspaper className={`mr-1 h-4 w-4 ${isFeedActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                <span className="text-sm font-sans">Feed</span>
              </DropdownMenuItem>

              {user && (
                <DropdownMenuItem
                  onClick={() =>
                    router.push(ownProfileHref ?? '/profile')
                  }
                  className={navItemClass(isProfileActive)}
                >
                  <Camera className={`mr-1 h-4 w-4 ${isProfileActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                  <span className="text-sm font-sans">Profile</span>
                </DropdownMenuItem>
              )}

              {user && (
                <DropdownMenuItem
                  onClick={() => router.push('/basket')}
                  className={`${navItemClass(isBasketActive)} flex items-center`}
                >
                  {/* Icon Wrapper for Badge Positioning */}
                  <span className="relative mr-1">
                    {isFetchingProfile ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <>
                        <Wallet className={`h-4 w-4 ${isBasketActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                        {/* Notification Badge */}
                        {badgeColor && (
                          <span
                            className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full border border-background ${badgeColor === 'red' ? 'bg-red-500' : 'bg-emerald-500'}`}
                            title={
                              !user ? 'Please log in' :
                              badgeColor === 'red' ? 'Basket needs attention' :
                              'Basket connected'
                            }
                          />
                        )}
                      </>
                    )}
                  </span>
                  <span className="text-sm font-sans">Basket</span>
                </DropdownMenuItem>
              )}

              <DropdownMenuItem
                onClick={() => router.push('/leaderboard')}
                className={navItemClass(isLeaderboardActive)}
              >
                <Trophy className={`mr-1 h-4 w-4 ${isLeaderboardActive ? 'text-amber-600 dark:text-amber-400' : ''}`} />
                <span className="text-sm font-sans">Leaderboard</span>
              </DropdownMenuItem>
            </div>

            <DropdownMenuSeparator className="my-2 bg-foreground/10 dark:bg-white/10" />

            <div className="space-y-1">
              <DropdownMenuItem
                className={navItemClass(false)}
                onSelect={(event) => {
                  event.preventDefault();
                  modeToggleRef.current?.click();
                }}
              >
                <div className="mr-1 flex h-4 w-4 items-center justify-center">
                  <ModeToggle ref={modeToggleRef} variant="ghost" />
                </div>
                <span className="text-sm font-sans">Theme</span>
              </DropdownMenuItem>

              {user && (
                <DropdownMenuItem
                  className={navItemClass(false)}
                  onClick={handleLogout}
                >
                  <LogOut className="mr-1 h-4 w-4" />
                  <span className="text-sm font-sans">Logout</span>
                </DropdownMenuItem>
              )}
            </div>

            <DropdownMenuItem
              className="mt-2.5 p-0 focus:bg-transparent flex justify-center items-center"
              onSelect={(event) => event.preventDefault()}
            >
              {user ? (
                <button
                  type="button"
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active w-full inline-flex items-center justify-center rounded-full px-5 py-2.5 text-sm font-semibold font-sans text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45"
                  onClick={() => {
                    setIsMenuOpen(false);
                    setShowPostSheet(true);
                  }}
                >
                  Post
                </button>
              ) : (
                <LoginButton
                  className="vzn-liquid-glass-btn-active w-full h-auto px-5 py-2.5 text-sm text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                  onLoginClick={() => {
                    setIsMenuOpen(false);
                    setShowAuthModal(true);
                  }}
                />
              )}
            </DropdownMenuItem>

            <div className="mt-2.5 border-t border-foreground/10 dark:border-white/10 pt-2 text-center text-[11px] text-muted-foreground/80">
              <Link
                href="/terms"
                className="hover:text-foreground transition-colors"
                onClick={() => setIsMenuOpen(false)}
              >
                Terms
              </Link>
              <span className="px-1.5">·</span>
              <Link
                href="/privacy"
                className="hover:text-foreground transition-colors"
                onClick={() => setIsMenuOpen(false)}
              >
                Privacy
              </Link>
            </div>

          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <PostSheet 
        isOpen={showPostSheet} 
        onClose={handlePostSheetClose} 
      />

      {/* Auth modal rendered OUTSIDE dropdown to prevent conflicts */}
      <AuthModal open={showAuthModal} onOpenChange={setShowAuthModal} />
    </>
  )
} 