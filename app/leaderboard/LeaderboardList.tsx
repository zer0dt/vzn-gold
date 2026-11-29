"use client";

import Link from "next/link";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/app/components/ui/avatar";
import type { LockLeaderboardEntry } from "@/app/lib/overlay/lock-likes";
import { wocAddressUrl } from "@/app/lib/explorer";
import { formatProfileDisplayName } from "@/app/lib/display-username";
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
      <div className="rounded-2xl border border-border/80 dark:border-border/70 bg-card/95 backdrop-blur p-8 text-center text-muted-foreground shadow-sm dark:shadow-none">
        No active lockers found yet
      </div>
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
        const bapHref = profilePath({ bap_id: profile.bap_id });
        return (
          <Link
            key={profile.bap_id ?? profile.locker_address}
            href={bapHref ?? wocAddressUrl(profile.locker_address)}
            target={bapHref ? undefined : "_blank"}
            rel={bapHref ? undefined : "noopener noreferrer"}
            className="block"
          >
            <div className="group flex items-center gap-4 p-4 rounded-2xl border border-border/80 dark:border-border/70 bg-card/95 backdrop-blur shadow-sm dark:shadow-none hover:border-amber-400/50 hover:bg-card transition-colors">
              <div className="relative">
                <Avatar className="h-12 w-12 ring-1 ring-border/60 group-hover:ring-amber-400/50 transition-all">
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
                  className={`absolute -left-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 font-mono text-[10px] tabular-nums ${
                    index === 0
                      ? "bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 text-black shadow-[0_6px_16px_-6px_rgba(245,158,11,0.6)]"
                      : "border border-border/60 bg-background/90 text-muted-foreground backdrop-blur"
                  }`}
                >
                  {index + 1}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div
                  className="font-nordwand font-bold truncate group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors"
                  title={fullName}
                >
                  {displayName}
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
                <div className="h-8 w-px bg-border/60" />

                {/* USD column */}
                <div className="text-right min-w-[60px] md:min-w-[80px]">
                  <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    USD
                  </div>
                  <div className="text-sm font-medium font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatUSD(profile.totalLockedSats, bsvPrice)}
                  </div>
                </div>
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
