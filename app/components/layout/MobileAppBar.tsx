'use client'

import { useEffect, useRef, useState } from "react"
import {
  Camera,
  Wallet,
  Newspaper,
  Loader2,
  Trophy,
  LogOut,
  Plus,
  Activity,
  LogIn,
} from "lucide-react"
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar"
import { ModeToggle } from '@/app/components/ui/mode-toggle'
import PostSheet from "@/app/components/PostSheet"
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
} from "@/app/components/ui/dropdown-menu"
import { formatCompactSupply } from "@/app/lib/formatCompactSupply"
import { profilePath } from "@/app/lib/profile-path"
import { formatTokenTicker } from "@/app/lib/formatTokenTicker"
import { VznGoldBarLogo } from "@/app/components/layout/VznGoldBarLogo"
import { useNetworkStats } from "@/app/hooks/use-network-stats"

export default function MobileAppBar() {
  const { user, logout, isLoading: isAuthLoading } = useAuth();
  const { blockHeight } = useBlockHeightContext();
  const { bsvPrice, isLoading: isPriceLoading } = useBSVPrice();
  const router = useRouter();
  const pathname = usePathname();
  const postButtonRef = useRef<HTMLButtonElement>(null);
  const [showPostSheet, setShowPostSheet] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [isAnyAuthModalOpen, setIsAnyAuthModalOpen] = useState(false);

  const { data: networkStats, isLoading: isNetworkStatsLoading } = useNetworkStats({
    enabled: isStatsOpen,
  });
  const tokenTicker =
    networkStats && !isNetworkStatsLoading ? formatTokenTicker(networkStats.symbol) : '';

  const {
    profileAvatarUrl,
    isFetchingProfile,
  } = useWallet();

  const handlePostSheetClose = () => {
    setShowPostSheet(false);
    setTimeout(() => {
      postButtonRef.current?.focus();
    }, 50);
  };

  const handleLogout = async () => {
    setIsProfileMenuOpen(false);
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
      setIsStatsOpen(false);
      setIsProfileMenuOpen(false);
    }
  }, [isAnyAuthModalOpen]);

  const ownProfileHref = user ? (profilePath({ bap_id: user.bapId }) ?? '/profile') : null;
  const isFeedActive = pathname === '/';
  const isProfileActive =
    pathname === '/profile' ||
    Boolean(ownProfileHref && pathname === ownProfileHref);
  const isBasketActive = Boolean(pathname?.startsWith('/basket'));
  const isLeaderboardActive = pathname === '/leaderboard';

  const iconBtnClass = (active: boolean) =>
    `relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 ${
      active
        ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active text-amber-600 dark:text-amber-400'
        : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] dark:text-foreground/75 dark:hover:text-foreground dark:hover:bg-white/[0.08]'
    }`;

  const menuItemClass = (active = false) =>
    `rounded-full px-3 py-2 cursor-pointer transition-all duration-200 ${
      active
        ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active font-semibold text-foreground focus:text-foreground'
        : 'text-foreground/90 hover:bg-foreground/[0.06] hover:text-foreground focus:bg-foreground/[0.06] focus:text-foreground dark:text-foreground/85 dark:hover:bg-white/10 dark:focus:bg-white/10'
    }`;

  return (
    <>
      {!isAnyAuthModalOpen && (
        <nav
          aria-label="Primary"
          className="mx-auto flex w-full max-w-[430px] items-center justify-center pointer-events-none"
        >
          <div className="pointer-events-auto w-full vzn-liquid-glass vzn-liquid-glass-menu rounded-full p-1.5">
            <div className="relative z-10 flex items-center justify-around gap-0.5">
              {/* Feed */}
              <Link
                href="/"
                aria-label="Feed"
                title="Feed"
                aria-current={isFeedActive ? 'page' : undefined}
                className={iconBtnClass(isFeedActive)}
              >
                <Newspaper className="h-[22px] w-[22px]" aria-hidden="true" />
              </Link>

              {/* Leaderboard */}
              <Link
                href="/leaderboard"
                aria-label="Leaderboard"
                title="Leaderboard"
                aria-current={isLeaderboardActive ? 'page' : undefined}
                className={iconBtnClass(isLeaderboardActive)}
              >
                <Trophy className="h-[22px] w-[22px]" aria-hidden="true" />
              </Link>

              {/* Basket (signed in) — left of center so Post stays dead-center */}
              {user && (
                <Link
                  href="/basket"
                  aria-label="Basket"
                  title="Basket"
                  aria-current={isBasketActive ? 'page' : undefined}
                  className={iconBtnClass(isBasketActive)}
                >
                  {isFetchingProfile ? (
                    <Loader2 className="h-[22px] w-[22px] animate-spin" aria-hidden="true" />
                  ) : (
                    <Wallet className="h-[22px] w-[22px]" aria-hidden="true" />
                  )}
                </Link>
              )}

              {/* Center action: Post (signed in) or Connect (signed out) */}
              {user ? (
                <button
                  ref={postButtonRef}
                  type="button"
                  aria-label="Create post"
                  title="Create post"
                  onClick={() => setShowPostSheet(true)}
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 transition-transform"
                >
                  <Plus className="h-[23px] w-[23px] stroke-[2.25]" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isAuthLoading}
                  aria-label="Connect wallet"
                  title="Connect wallet"
                  onClick={() => setShowAuthModal(true)}
                  className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 transition-transform disabled:opacity-60"
                >
                  {isAuthLoading ? (
                    <Loader2 className="h-[21px] w-[21px] animate-spin" aria-hidden="true" />
                  ) : (
                    <LogIn className="h-[21px] w-[21px]" aria-hidden="true" />
                  )}
                </button>
              )}

              {/* VZN & Network Stats popover trigger */}
              <DropdownMenu open={isStatsOpen} onOpenChange={setIsStatsOpen}>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="VZN network stats"
                    title="VZN network stats"
                    className={iconBtnClass(isStatsOpen)}
                  >
                    <Activity className="h-[22px] w-[22px]" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  liquidGlass
                  align="center"
                  side="top"
                  className="vzn-liquid-glass-menu w-72 max-w-[calc(100vw-2rem)] mb-2 p-2.5 max-h-[calc(var(--radix-dropdown-menu-content-available-height)-8px)] overflow-y-auto"
                  collisionPadding={16}
                  style={{ zIndex: 105 }}
                  sideOffset={14}
                  onCloseAutoFocus={(e) => e.preventDefault()}
                >
                  <div className="flex justify-center items-center py-2">
                    <VznGoldBarLogo className="h-11 w-auto" />
                  </div>

                  <div className="my-1.5 grid grid-cols-2 gap-2">
                    {/* Supply */}
                    <div className="vzn-liquid-glass-inset col-span-2 flex flex-col rounded-2xl px-3.5 py-2.5">
                      <div className="flex items-center justify-center mb-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Supply</span>
                      </div>
                      {isNetworkStatsLoading || networkStats === null ? (
                        <div className="flex h-10 items-center justify-center">
                          <Loader2 className="h-4 w-4 animate-spin text-amber-500/80" />
                        </div>
                      ) : (
                        <>
                          <span className="text-sm font-mono tabular-nums text-center text-foreground whitespace-nowrap">
                            {formatCompactSupply(networkStats.mintedTokens)} /{' '}
                            {formatCompactSupply(networkStats.totalTokens)}
                            {tokenTicker ? ` ${tokenTicker}` : ''}
                          </span>
                          <span className="mt-0.5 text-center font-mono tabular-nums text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                            {networkStats.mintedPercentage.toFixed(2)}% minted
                          </span>
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full border border-white/50 dark:border-white/10 bg-foreground/[0.08] dark:bg-black/35 backdrop-blur-sm">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-500"
                              style={{ width: `${Math.min(networkStats.mintedPercentage, 100)}%` }}
                            />
                          </div>
                        </>
                      )}
                    </div>

                    {/* Block Height */}
                    <div className="vzn-liquid-glass-inset flex flex-col justify-center rounded-2xl px-2.5 py-2.5">
                      <div className="flex items-center justify-center mb-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground whitespace-nowrap">Block Height</span>
                      </div>
                      {blockHeight ? (
                        <span className="text-xs font-mono tabular-nums text-center text-foreground whitespace-nowrap">
                          {blockHeight.toLocaleString()}
                        </span>
                      ) : (
                        <div className="flex items-center justify-center h-5">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-500/80" />
                        </div>
                      )}
                    </div>

                    {/* Satoshi Price */}
                    <div className="vzn-liquid-glass-inset flex flex-col justify-center rounded-2xl px-2.5 py-2.5">
                      <div className="flex items-center justify-center mb-1">
                        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground whitespace-nowrap">sat price</span>
                      </div>
                      {!isPriceLoading && bsvPrice ? (
                        <span className="text-xs font-mono tabular-nums text-center text-foreground whitespace-nowrap">
                          ${(bsvPrice / 100000000).toFixed(8)}
                        </span>
                      ) : (
                        <div className="flex items-center justify-center h-5">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500/80" />
                        </div>
                      )}
                    </div>
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Theme toggle */}
              <ModeToggle
                variant="ghost"
                title="Toggle theme"
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] dark:text-foreground/75 dark:hover:text-foreground dark:hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 transition-all [&_svg]:h-[22px] [&_svg]:w-[22px]"
              />

              {/* Profile avatar (signed in) — opens compact Profile / Logout popover */}
              {user && (
                <DropdownMenu open={isProfileMenuOpen} onOpenChange={setIsProfileMenuOpen}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label="Account menu"
                      title="Profile & Logout"
                      className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full p-[3px] transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 ${
                        isProfileActive || isProfileMenuOpen
                          ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active'
                          : 'hover:bg-foreground/[0.06] dark:hover:bg-white/[0.08]'
                      }`}
                    >
                      <Avatar
                        className={`h-9 w-9 bg-muted ${
                          isProfileActive || isProfileMenuOpen
                            ? 'ring-2 ring-amber-500/90 dark:ring-amber-400/90'
                            : 'ring-1 ring-white/70 dark:ring-white/20'
                        }`}
                      >
                        {profileAvatarUrl ? (
                          <AvatarImage src={profileAvatarUrl} alt="" />
                        ) : (
                          <AvatarImage src="/default-avy.png" alt="" />
                        )}
                        <AvatarFallback className="bg-gray-200 dark:bg-gray-700 animate-pulse" />
                      </Avatar>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    liquidGlass
                    align="end"
                    side="top"
                    className="vzn-liquid-glass-menu w-44 mb-2 p-2"
                    collisionPadding={16}
                    style={{ zIndex: 105 }}
                    sideOffset={14}
                    onCloseAutoFocus={(e) => e.preventDefault()}
                  >
                    <div className="space-y-1">
                      <DropdownMenuItem
                        onClick={() => {
                          setIsProfileMenuOpen(false);
                          router.push(ownProfileHref ?? '/profile');
                        }}
                        className={menuItemClass(isProfileActive)}
                      >
                        <Camera
                          className={`mr-1 h-4 w-4 ${
                            isProfileActive ? 'text-amber-600 dark:text-amber-400' : ''
                          }`}
                        />
                        <span className="text-sm font-sans">Profile</span>
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onClick={handleLogout}
                        className={menuItemClass(false)}
                      >
                        <LogOut className="mr-1 h-4 w-4" />
                        <span className="text-sm font-sans">Logout</span>
                      </DropdownMenuItem>
                    </div>
                    <div className="mt-2 border-t border-foreground/10 dark:border-white/10 pt-2 text-center text-[11px] text-muted-foreground/80">
                      <Link
                        href="/terms"
                        className="hover:text-foreground transition-colors"
                        onClick={() => setIsProfileMenuOpen(false)}
                      >
                        Terms
                      </Link>
                      <span className="px-1.5">·</span>
                      <Link
                        href="/privacy"
                        className="hover:text-foreground transition-colors"
                        onClick={() => setIsProfileMenuOpen(false)}
                      >
                        Privacy
                      </Link>
                    </div>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </nav>
      )}

      <PostSheet
        isOpen={showPostSheet}
        onClose={handlePostSheetClose}
      />

      {/* Auth modal rendered OUTSIDE dropdown to prevent conflicts */}
      <AuthModal open={showAuthModal} onOpenChange={setShowAuthModal} />
    </>
  );
}
