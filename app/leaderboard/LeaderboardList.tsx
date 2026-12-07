"use client";

import Image from "next/image";
import Link from "next/link";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/app/components/ui/avatar";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";
import type { LockLeaderboardEntry } from "@/app/lib/overlay/lock-likes";
import { wocAddressUrl } from "@/app/lib/explorer";
import {
  formatProfileDisplayName,
  isBapIdLikeUsername,
  shortenIdentifier,
} from "@/app/lib/display-username";
import { profilePath } from "@/app/lib/profile-path";
import { formatSatsAbbreviated, formatUSD } from "@/app/lib/utils";

interface LeaderboardListProps {
  rankedProfiles: LockLeaderboardEntry[];
  bsvPrice: number;
  showUSD?: boolean;
  onToggleCurrency?: () => void;
}

export default function LeaderboardList({
  rankedProfiles,
  bsvPrice,
  showUSD = false,
  onToggleCurrency,
}: LeaderboardListProps) {
  if (!rankedProfiles || rankedProfiles.length === 0) {
    return (
      <LiquidGlassCard className="rounded-3xl p-8 text-center text-muted-foreground">
        No active lockers found yet
      </LiquidGlassCard>
    );
  }

  return (
    <div className="space-y-2">
      {rankedProfiles.map((profile, index) => {
        const fullName =
          profile.username ||
          profile.bap_id ||
          `..${profile.locker_address.slice(-12)}`;
        const displayName = formatProfileDisplayName(profile.username, {
          bapId: profile.bap_id,
          fallback: fullName,
        });
        const isVerified = Boolean(
          profile.username &&
            !isBapIdLikeUsername(profile.username, profile.bap_id)
        );
        const bapHref = profilePath({ bap_id: profile.bap_id });
        const shortBapId =
          isVerified && profile.bap_id
            ? shortenIdentifier(profile.bap_id, 5, 4)
            : null;
        const lockSummaryTitle = `${fullName} · ${profile.totalLockedSats.toLocaleString()} sats · ${profile.activeLocksCount} active lock${profile.activeLocksCount !== 1 ? "s" : ""}`;
        return (
          <Link
            key={profile.bap_id ?? profile.locker_address}
            href={bapHref ?? wocAddressUrl(profile.locker_address)}
            target={bapHref ? undefined : "_blank"}
            rel={bapHref ? undefined : "noopener noreferrer"}
            title={lockSummaryTitle}
            className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
          >
            <LiquidGlassCard className="group rounded-2xl px-3.5 py-2.5">
              <div className="flex items-center gap-3">
                <span
                  className={`flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums ${
                    index === 0
                      ? "bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 text-black shadow-[0_6px_16px_-6px_rgba(245,158,11,0.65)]"
                      : "text-muted-foreground"
                  }`}
                >
                  {index + 1}
                </span>

                <Avatar className="h-9 w-9 shrink-0 ring-1 ring-foreground/10 dark:ring-white/15 group-hover:ring-amber-400/60 transition-all">
                  <AvatarImage
                    src={profile.avatar_url || "/default-avy.png"}
                    alt={profile.username || "User avatar"}
                  />
                  <AvatarFallback>
                    {profile.username
                      ? profile.username.charAt(0).toUpperCase()
                      : "B"}
                  </AvatarFallback>
                </Avatar>

                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span
                    className="font-nordwand text-sm sm:text-[15px] font-bold truncate text-foreground group-hover:text-amber-700 dark:group-hover:text-amber-300 transition-colors"
                    title={fullName}
                  >
                    {displayName}
                  </span>
                  {isVerified ? (
                    <Image
                      src="/icons/orange-verified.svg"
                      alt="Verified"
                      title="Verified"
                      width={16}
                      height={16}
                      className="inline-block align-middle flex-shrink-0"
                      loading="lazy"
                    />
                  ) : null}
                  {shortBapId ? (
                    <span
                      className="truncate font-mono text-[11px] text-muted-foreground/80"
                      title={profile.bap_id ?? undefined}
                    >
                      {shortBapId}
                    </span>
                  ) : null}
                </div>

                {/* Clickable unit toggle (Sats <-> USD) */}
                <button
                  type="button"
                  onClick={(e) => {
                    if (!onToggleCurrency) return;
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleCurrency();
                  }}
                  title="Click to toggle currency"
                  className="shrink-0 rounded-full px-2 py-1 font-mono tabular-nums transition-colors hover:bg-foreground/[0.06] dark:hover:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
                >
                  {showUSD ? (
                    <span className="text-xs sm:text-sm font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {formatUSD(profile.totalLockedSats, bsvPrice)}
                    </span>
                  ) : (
                    <span className="text-xs sm:text-sm font-semibold text-foreground whitespace-nowrap">
                      {formatSatsAbbreviated(profile.totalLockedSats)}{" "}
                      <span className="text-[10px] font-normal uppercase tracking-[0.08em] text-muted-foreground">
                        sats
                      </span>
                    </span>
                  )}
                </button>
              </div>
            </LiquidGlassCard>
          </Link>
        );
      })}
    </div>
  );
}
