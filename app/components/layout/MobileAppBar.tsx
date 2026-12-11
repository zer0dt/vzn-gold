'use client'

import { useEffect, useRef, useState } from "react"
import {
  Wallet,
  Newspaper,
  Loader2,
  Trophy,
  Plus,
  Activity,
  LogIn,
} from "lucide-react"
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { Avatar, AvatarImage, AvatarFallback } from "@/app/components/ui/avatar"
import { ModeToggle } from '@/app/components/ui/mode-toggle'
import PostSheet from "@/app/components/PostSheet"
import AuthModal from './AuthModal'
import { useAuth } from '@/app/contexts/AuthContext'
import { useWallet } from '@/app/hooks/use-wallet'
import { profilePath } from "@/app/lib/profile-path"

export default function MobileAppBar() {
  const { user, isLoading: isAuthLoading } = useAuth();
  const pathname = usePathname();
  const postButtonRef = useRef<HTMLButtonElement>(null);
  const [showPostSheet, setShowPostSheet] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [isAnyAuthModalOpen, setIsAnyAuthModalOpen] = useState(false);

  const {
    profileAvatarUrl,
    isFetchingProfile,
    mintReadyUtxoCount,
  } = useWallet();

  const handlePostSheetClose = () => {
    setShowPostSheet(false);
    setTimeout(() => {
      postButtonRef.current?.focus();
    }, 50);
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

  const ownProfileHref = user ? (profilePath({ bap_id: user.bapId }) ?? '/profile') : null;
  const isFeedActive = pathname === '/';
  const isProfileActive =
    pathname === '/profile' ||
    Boolean(ownProfileHref && pathname === ownProfileHref);
  const isBasketActive = Boolean(pathname?.startsWith('/basket'));
  const isLeaderboardActive = pathname === '/leaderboard';
  const isPulseActive = pathname === '/pulse';

  const iconBtnClass = (active: boolean) =>
    `relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 ${
      active
        ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active text-amber-600 dark:text-amber-400'
        : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] dark:text-foreground/75 dark:hover:text-foreground dark:hover:bg-white/[0.08]'
    }`;

  const pulseLink = (
    <Link
      href="/pulse"
      aria-label="VZN Pulse"
      title="VZN Pulse"
      aria-current={isPulseActive ? 'page' : undefined}
      className={iconBtnClass(isPulseActive)}
    >
      <Activity className="h-[22px] w-[22px]" aria-hidden="true" />
    </Link>
  );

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

              {/* VZN Pulse — left of center when signed in so Post stays dead-center */}
              {user && pulseLink}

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

              {/* VZN Pulse — right of center when signed out so Connect stays dead-center */}
              {!user && pulseLink}

              {/* Basket (signed in) */}
              {user && (
                <Link
                  href="/basket"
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
                  aria-current={isBasketActive ? 'page' : undefined}
                  className={iconBtnClass(isBasketActive)}
                >
                  {isFetchingProfile ? (
                    <Loader2 className="h-[22px] w-[22px] animate-spin" aria-hidden="true" />
                  ) : (
                    <span className="relative inline-flex">
                      <Wallet className="h-[22px] w-[22px]" aria-hidden="true" />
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
                    </span>
                  )}
                </Link>
              )}

              {/* Theme toggle */}
              <ModeToggle
                variant="ghost"
                title="Toggle theme"
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06] dark:text-foreground/75 dark:hover:text-foreground dark:hover:bg-white/[0.08] focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 transition-all [&_svg]:h-[22px] [&_svg]:w-[22px]"
              />

              {/* Profile avatar (signed in) — direct link to own profile */}
              {user && (
                <Link
                  href={ownProfileHref ?? '/profile'}
                  aria-label="Profile"
                  title="Profile"
                  aria-current={isProfileActive ? 'page' : undefined}
                  className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full p-[3px] transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 active:scale-95 ${
                    isProfileActive
                      ? 'vzn-liquid-glass-btn vzn-liquid-glass-btn-active'
                      : 'hover:bg-foreground/[0.06] dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Avatar
                    className={`h-9 w-9 bg-muted ${
                      isProfileActive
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
                </Link>
              )}
            </div>
          </div>
        </nav>
      )}

      <PostSheet
        isOpen={showPostSheet}
        onClose={handlePostSheetClose}
      />

      {/* Auth modal rendered OUTSIDE nav to prevent focus conflicts */}
      <AuthModal open={showAuthModal} onOpenChange={setShowAuthModal} />
    </>
  );
}
