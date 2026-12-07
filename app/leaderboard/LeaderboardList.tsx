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
} from "@/app/lib/display-username";
import { profilePath } from "@/app/lib/profile-path";
import { formatSatsAbbreviated, formatUSD } from "@/app/lib/utils";

interface LeaderboardListProps {
  rankedProfiles: LockLeaderboardEntry[];
  bsvPrice: number;
}

export default function LeaderboardList({
  rankedProfiles,
  bsvPrice,
}: LeaderboardListProps) {
  if (!rankedProfiles || rankedProfiles.length === 0) {
    return (
      <LiquidGlassCard className="rounded-3xl p-8 text-center text-muted-foreground">
        No active lockers found yet
      </LiquidGlassCard>
    );
  }

  return (
    <div className="space-y-3">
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
        return (
          <Link
            key={profile.bap_id ?? profile.locker_address}
            href={bapHref ?? wocAddressUrl(profile.locker_address)}
            target={bapHref ? undefined : "_blank"}
            rel={bapHref ? undefined : "noopener noreferrer"}
            className="block rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
          >
            <LiquidGlassCard className="group rounded-3xl p-4 transition-transform duration-200 hover:-translate-y-[1px]">
              <div className="flex items-center gap-4">
                <div className="relative">
                  <Avatar className="h-12 w-12 ring-1 ring-foreground/10 dark:ring-white/15 group-hover:ring-amber-400/60 transition-all">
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
                  <span
                    className={`absolute -left-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-semibold tabular-nums ${
                      index === 0
                        ? "bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 text-black shadow-[0_6px_16px_-6px_rgba(245,158,11,0.65)]"
                        : "border border-white/80 bg-white/85 text-foreground/80 shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-black/70 dark:text-foreground/85"
                    }`}
                  >
                    {index + 1}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 max-w-full">
                    <span
                      className="font-nordwand font-bold truncate text-foreground group-hover:text-amber-700 dark:group-hover:text-amber-300 transition-colors"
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
                  </div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    {profile.activeLocksCount} active lock
                    {profile.activeLocksCount !== 1 ? "s" : ""}
                  </div>
                </div>

                {/* Sats and USD columns - same on mobile and desktop */}
                <div className="flex gap-4 md:gap-6 items-center">
                  {/* Sats column */}
                  <div className="text-right min-w-[70px] md:min-w-[100px]">
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      Sats
                    </div>
                    <div className="text-sm font-medium font-mono tabular-nums text-foreground">
                      {formatSatsAbbreviated(profile.totalLockedSats)}
                    </div>
                  </div>

                  {/* Divider */}
                  <div className="h-8 w-px bg-foreground/10 dark:bg-white/10" />

                  {/* USD column */}
                  <div className="text-right min-w-[60px] md:min-w-[80px]">
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      USD
                    </div>
                    <div className="text-sm font-medium font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatUSD(profile.totalLockedSats, bsvPrice)}
                    </div>
                  </div>
                </div>
              </div>
            </LiquidGlassCard>
          </Link>
        );
      })}
    </div>
  );
}
