import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ExternalLink, Link2, Loader2, MessageSquare } from "lucide-react";
import Link from "next/link";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/app/components/ui/avatar";
import { Button } from "@/app/components/ui/button";
import { useActiveLocks } from "@/app/contexts/ActiveLocksContext";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/app/components/ui/popover";
import { useToast } from "@/app/hooks/use-toast";
import { formatProfileDisplayName } from "@/app/lib/display-username";
import { profilePath } from "@/app/lib/profile-path";
import type { OverlayLockLikeWithLocker } from "@/app/lib/overlay/lock-likes";
import { patchLockSummariesAcrossPostCaches } from "@/app/lib/posts";
import { cn, formatSatsAbbreviated, formatShortTxid } from "@/app/lib/utils";
import { ThinkingOrb } from "thinking-orbs";
import type { PostProps } from "./postTypes";

/** Query key for a post's lock-likes; invalidate it after a lock lands on the overlay. */
export const lockLikesQueryKey = (postTxid: string) => ["lock-likes", postTxid] as const;

async function fetchLockLikes(
  postTxid: string,
  blockHeight?: number,
  refresh = false,
): Promise<OverlayLockLikeWithLocker[]> {
  const params = new URLSearchParams({ post: postTxid });
  if (blockHeight && blockHeight > 0) {
    params.set("tip", String(Math.floor(blockHeight)));
  }
  if (refresh) {
    params.set("refresh", "1");
  }
  const response = await fetch(
    `/api/overlay/lock-likes?${params.toString()}`,
    refresh ? { cache: "no-store" } : undefined,
  );
  const body = (await response.json().catch(() => ({}))) as {
    likesByPost?: Record<string, OverlayLockLikeWithLocker[]>;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(body.error || `Lock-like lookup failed (${response.status})`);
  }
  return body.likesByPost?.[postTxid.toLowerCase()] ?? [];
}

type PostActionsProps = {
  post: PostProps["post"];
  replyCount: number;
  blockHeight: number;
  isLocking?: boolean;
  isInstantMintEnabled?: boolean;
  onShowComments: () => void;
  onShowLock: (event?: React.MouseEvent) => void;
};

/**
 * Displays the action bar below the post content, including buttons/indicators
 * for comments, copy link, and likes (locked sats).
 */
export const PostActions = React.memo(
  ({
    post,
    replyCount,
    blockHeight,
    isLocking = false,
    isInstantMintEnabled = false,
    onShowComments,
    onShowLock,
  }: PostActionsProps) => {
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const [isPopoverOpen, setIsPopoverOpen] = useState(false);
    const [expandedLockers, setExpandedLockers] = useState<Record<string, boolean>>({});
    const [isAmountAnimating, setIsAmountAnimating] = useState(false);
    const prevTotalRef = useRef<number | null>(null);

    const toggleLocker = (key: string) => {
      setExpandedLockers((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const hasHydratedSummary = typeof post.locked_sats === "number";
    const forceFreshDetailsRef = useRef(false);
    const lastRevalidatedSummaryRef = useRef<number | null>(null);

    const { data: likes, isPending: likesPending, isFetching: likesFetching } = useQuery({
      queryKey: lockLikesQueryKey(post.txid),
      queryFn: () => {
        const refresh = forceFreshDetailsRef.current;
        forceFreshDetailsRef.current = false;
        return fetchLockLikes(post.txid, blockHeight, refresh);
      },
      staleTime: 30_000,
      enabled: isPopoverOpen || !hasHydratedSummary,
    });

    const prefetchLockDetails = useCallback(() => {
      if (!hasHydratedSummary) return;
      void queryClient.prefetchQuery({
        queryKey: lockLikesQueryKey(post.txid),
        queryFn: () => fetchLockLikes(post.txid, blockHeight),
        staleTime: 30_000,
      });
    }, [queryClient, post.txid, blockHeight, hasHydratedSummary]);

    const hasResolvedBlockHeight = blockHeight > 0;
    const hasDetailData = likes !== undefined && hasResolvedBlockHeight;
    const isReady = hasDetailData || hasHydratedSummary;

    const activeLikes = useMemo(
      () =>
        hasResolvedBlockHeight && likes
          ? likes.filter((like) => like.unlock_height > blockHeight)
          : [],
      [hasResolvedBlockHeight, likes, blockHeight],
    );
    const detailTotalSats = useMemo(
      () => activeLikes.reduce((sum, like) => sum + like.sats_amount, 0),
      [activeLikes],
    );
    // Always trust the live hydrated feed summary on the card itself so a stale, disabled
    // ['lock-likes', txid] cache entry (e.g. `[]` from before the post had locks) can never
    // overwrite a fresh `post.locked_sats` back to 0.
    const useDetailForTotals =
      hasDetailData && (!hasHydratedSummary || (isPopoverOpen && !likesFetching));

    const totalLockedSats = useDetailForTotals
      ? detailTotalSats
      : hasHydratedSummary
        ? (post.locked_sats ?? 0)
        : 0;

    const { userId, postIds } = useActiveLocks();
    // A confirmed lock reaches the post cache before the vault index catches up.
    const lockedByMe = Boolean(userId && (
      postIds.has(post.txid.toLowerCase()) ||
      (hasResolvedBlockHeight && post.likes?.some(like =>
        like.user_id === userId && !like.is_spent && like.unlock_height > blockHeight
      ))
    ));
    const hasLockedSats = isReady && (lockedByMe || totalLockedSats > 0);
    const lockLabel = isLocking
      ? "Minting lock-like…"
      : isInstantMintEnabled
        ? "1-tap lock-like mint (Shift+click for details)"
        : "Like with locked sats";

    useEffect(() => {
      if (!isPopoverOpen) {
        lastRevalidatedSummaryRef.current = null;
        return;
      }
      if (!hasHydratedSummary || !hasDetailData || likesFetching) return;
      const summarySats = post.locked_sats ?? 0;
      if (detailTotalSats === summarySats) {
        lastRevalidatedSummaryRef.current = null;
        return;
      }
      if (detailTotalSats > summarySats) {
        // Lock Terminal loaded a fresher total than the card summary; sync it back
        // so closing the popover never reverts the card to an older amount.
        patchLockSummariesAcrossPostCaches(queryClient, {
          [post.txid.toLowerCase()]: {
            totalSats: detailTotalSats,
            count: activeLikes.length,
          },
        });
        return;
      }
      if (lastRevalidatedSummaryRef.current !== summarySats) {
        lastRevalidatedSummaryRef.current = summarySats;
        forceFreshDetailsRef.current = true;
        void queryClient.invalidateQueries({
          queryKey: lockLikesQueryKey(post.txid),
          exact: true,
        });
      }
    }, [
      isPopoverOpen,
      hasHydratedSummary,
      hasDetailData,
      likesFetching,
      detailTotalSats,
      activeLikes.length,
      post.locked_sats,
      post.txid,
      queryClient,
    ]);

    useEffect(() => {
      if (!isReady) return;
      if (prevTotalRef.current === null) {
        prevTotalRef.current = totalLockedSats;
        return;
      }
      if (totalLockedSats !== prevTotalRef.current) {
        prevTotalRef.current = totalLockedSats;
        setIsAmountAnimating(true);
        const timer = setTimeout(() => setIsAmountAnimating(false), 600);
        return () => clearTimeout(timer);
      }
    }, [isReady, totalLockedSats]);

    // Aggregate active locks by locker so the popover shows one row per user
    // (top lockers), with individual locks expandable in an accordion.
    const topLockers = useMemo(() => {
      type LockerRow = {
        key: string;
        lockerAddress: string;
        profile: OverlayLockLikeWithLocker["liker_profile"];
        sats: number;
        count: number;
        locks: OverlayLockLikeWithLocker[];
      };
      const byLocker = new Map<string, LockerRow>();
      for (const like of activeLikes) {
        const key = like.liker_profile?.bap_id ?? like.locker_address;
        const existing = byLocker.get(key);
        if (existing) {
          existing.sats += like.sats_amount;
          existing.count += 1;
          existing.locks.push(like);
        } else {
          byLocker.set(key, {
            key,
            lockerAddress: like.locker_address,
            profile: like.liker_profile,
            sats: like.sats_amount,
            count: 1,
            locks: [like],
          });
        }
      }
      return [...byLocker.values()]
        .map((row) => ({
          ...row,
          locks: [...row.locks].sort(
            (a, b) => b.sats_amount - a.sats_amount || b.unlock_height - a.unlock_height,
          ),
        }))
        .sort((a, b) => b.sats - a.sats);
    }, [activeLikes]);

    const opBapId = post.profile?.bap_id ?? null;
    const opAddresses = new Set(
      [post.author_address, post.wallet_address].filter(Boolean) as string[],
    );

    const handleShowCommentsClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      onShowComments();
    };

    const handleShowLockClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (isLocking) return;
      onShowLock(e);
    };

    const handleCopyLink = (e: React.MouseEvent) => {
      e.stopPropagation();
      const url = `${window.location.origin}/tx/${post.txid}`;
      navigator.clipboard
        .writeText(url)
        .then(() => {
          toast({ description: "Post link copied!", duration: 1500 });
        })
        .catch(() => {
          toast({
            variant: "destructive",
            description: "Failed to copy link",
            duration: 1500,
          });
        });
    };

    const stopPropagation = (e: React.MouseEvent) => {
      e.stopPropagation();
    };

    return (
      <div className="relative mt-1 flex min-h-7 items-center justify-between pr-6 font-post-sans">
        {/* Left - Comments (match like: icon size + text-xs mono/sans count row) */}
        <div className="flex items-center min-w-[48px]">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                "h-6 w-6 rounded-full hover:bg-muted/80 transition-colors group",
                replyCount > 0
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
              onClick={handleShowCommentsClick}
              title={
                replyCount > 0
                  ? `${replyCount} repl${replyCount === 1 ? "y" : "ies"}`
                  : "Reply"
              }
            >
              <MessageSquare
                className={cn(
                  "h-4 w-4 transition-colors fill-none",
                  replyCount > 0
                    ? "text-foreground stroke-[2px]"
                    : "text-muted-foreground stroke-[1.5px] group-hover:text-foreground",
                )}
              />
            </Button>
            <button
              type="button"
              className={cn(
                "flex items-baseline gap-1 text-xs cursor-pointer select-none text-left transition-colors",
                replyCount > 0
                  ? "text-muted-foreground hover:text-foreground"
                  : "text-muted-foreground/85 hover:text-foreground",
              )}
              onClick={handleShowCommentsClick}
              title={
                replyCount > 0
                  ? `${replyCount} repl${replyCount === 1 ? "y" : "ies"}`
                  : "Reply"
              }
            >
              <span
                className={cn(
                  "transition-transform font-medium font-post-mono tabular-nums",
                  replyCount > 0 ? "text-foreground" : "",
                )}
              >
                {replyCount}
              </span>
              <span className="font-post-sans">
                {replyCount === 1 ? "reply" : "replies"}
              </span>
            </button>
          </div>
        </div>

        {/* Middle - Like (locked sats, centered) */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              disabled={isLocking}
              className={cn(
                "h-7 w-7 rounded-full transition-colors group",
                hasLockedSats
                  ? "text-black hover:bg-foreground/10 dark:text-primary dark:hover:bg-primary/10"
                  : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
              )}
              onClick={handleShowLockClick}
              aria-label={lockedByMe ? `${lockLabel}. You have sats locked on this post.` : lockLabel}
              title={lockLabel}
            >
              {isLocking ? (
                <Loader2
                  className="h-4 w-4 animate-spin text-amber-500 dark:text-amber-400"
                  aria-hidden="true"
                />
              ) : (
                <ThinkingOrb
                  state="searching"
                  size={20}
                  speed={0.7}
                  theme="auto"
                  style={{ width: 26, height: 26 }}
                  className={cn(
                    "transition-[filter] duration-300",
                    lockedByMe
                      ? "vzn-orb-gold-mine"
                      : hasLockedSats
                        ? "vzn-orb-gold"
                        : undefined,
                  )}
                  aria-hidden="true"
                />
              )}
            </Button>
            <Popover open={isPopoverOpen} onOpenChange={setIsPopoverOpen}>
              <PopoverTrigger asChild>
                <button
                  className={cn(
                    "flex w-[4.75rem] items-baseline justify-start gap-1 whitespace-nowrap text-xs transition-colors",
                    isReady && totalLockedSats > 0
                      ? "cursor-pointer text-muted-foreground hover:text-foreground hover:underline underline-offset-2 decoration-black/60 dark:decoration-amber-400/70"
                      : "text-muted-foreground/85 hover:text-foreground",
                  )}
                  onClick={stopPropagation}
                  onPointerEnter={totalLockedSats > 0 ? prefetchLockDetails : undefined}
                  onFocus={totalLockedSats > 0 ? prefetchLockDetails : undefined}
                  disabled={!isReady || totalLockedSats === 0}
                  title={
                    !isReady
                      ? "Loading active locks"
                      : totalLockedSats > 0
                        ? `${totalLockedSats.toLocaleString()} sats locked`
                        : "No active locks"
                  }
                >
                  <span
                    className={cn(
                      "transition-transform font-medium font-post-mono tabular-nums",
                      isReady && totalLockedSats > 0
                        ? "text-black dark:text-primary font-semibold"
                        : "",
                      isAmountAnimating && "animate-scale-bounce motion-reduce:!animate-none",
                    )}
                  >
                    {isReady ? formatSatsAbbreviated(totalLockedSats) : "..."}
                  </span>
                  <span className="font-post-sans">sats</span>
                </button>
              </PopoverTrigger>
              <PopoverContent
                panel
                className="w-[min(22rem,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] sm:w-[24rem] sm:max-w-none font-post-sans"
                align="center"
                sideOffset={8}
                onClick={stopPropagation}
              >
                <div className="flex items-center gap-2 border-b border-foreground/10 dark:border-white/10 px-4 py-3">
                  <span className="relative flex h-2 w-2 flex-shrink-0">
                    <span className="absolute inset-0 animate-ping rounded-full bg-amber-400/70" />
                    <span className="relative h-2 w-2 rounded-full bg-amber-400" />
                  </span>
                  <span className="font-mono text-xs uppercase tracking-[0.18em] text-muted-foreground">
                    Lock Terminal
                  </span>
                </div>

                <div className="p-3.5">
                  {likesPending || !hasResolvedBlockHeight ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="h-5 w-5 animate-spin text-amber-500/80" />
                    </div>
                  ) : topLockers.length === 0 ? (
                    <div className="py-5 text-center text-sm text-muted-foreground">
                      No active locks yet.
                    </div>
                  ) : (
                    <div className="max-h-[360px] space-y-1 overflow-y-auto pr-1">
                      {(() => {
                        const totalAllLocksSats = topLockers.reduce(
                          (sum, item) => sum + item.sats,
                          0,
                        );
                        return topLockers.map((entry, index) => {
                          const profile = entry.profile;
                          const fullName =
                            profile?.username ||
                            profile?.bap_id ||
                            `..${entry.lockerAddress.slice(-6)}`;
                          const displayName = formatProfileDisplayName(profile?.username, {
                            bapId: profile?.bap_id,
                            fallback: fullName,
                          });
                          const isOp = opBapId
                            ? profile?.bap_id === opBapId
                            : opAddresses.has(entry.lockerAddress);
                          const share =
                            totalAllLocksSats > 0
                              ? (entry.sats / totalAllLocksSats) * 100
                              : 0;
                          const shareRounded = Math.round(share);

                          const profileHref = profilePath({ bap_id: profile?.bap_id });

                          const isExpanded = Boolean(expandedLockers[entry.key]);

                          return (
                            <div
                              key={entry.key}
                              className={cn(
                                "rounded-2xl transition-colors",
                                isExpanded && "vzn-inset p-1",
                              )}
                            >
                              <div
                                role="button"
                                tabIndex={0}
                                aria-expanded={isExpanded}
                                onClick={() => toggleLocker(entry.key)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    toggleLocker(entry.key);
                                  }
                                }}
                                title={`${fullName} · ${entry.sats.toLocaleString()} sats (${shareRounded}%) · ${entry.count} ${entry.count === 1 ? "lock" : "locks"}`}
                                className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 select-none transition-colors hover:bg-foreground/5 dark:hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                              >
                                <span className="w-4 flex-shrink-0 text-center font-post-mono text-[11px] tabular-nums text-muted-foreground">
                                  {index + 1}
                                </span>
                                {profileHref ? (
                                  <Link
                                    href={profileHref}
                                    onClick={stopPropagation}
                                    title={`View ${fullName} profile`}
                                    className="flex-shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                                  >
                                    <Avatar className="h-7 w-7 flex-shrink-0 cursor-pointer ring-1 ring-foreground/15 dark:ring-white/15 bg-muted transition-opacity hover:opacity-80">
                                      {profile?.avatar_url ? (
                                        <AvatarImage
                                          src={profile.avatar_url}
                                          alt={`${displayName} avatar`}
                                        />
                                      ) : (
                                        <AvatarImage
                                          src="/default-avy.png"
                                          alt="default"
                                        />
                                      )}
                                      <AvatarFallback>
                                        {displayName.charAt(0).toUpperCase()}
                                      </AvatarFallback>
                                    </Avatar>
                                  </Link>
                                ) : (
                                  <Avatar className="h-7 w-7 flex-shrink-0 ring-1 ring-foreground/15 dark:ring-white/15 bg-muted">
                                    <AvatarImage
                                      src="/default-avy.png"
                                      alt="default"
                                    />
                                    <AvatarFallback>
                                      {displayName.charAt(0).toUpperCase()}
                                    </AvatarFallback>
                                  </Avatar>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className="flex min-w-0 items-center gap-1.5 truncate text-xs text-foreground"
                                      title={fullName}
                                    >
                                      <span className="truncate font-nordwand text-[13px] font-bold">
                                        {displayName}
                                      </span>
                                      {isOp && (
                                        <span className="inline-flex flex-shrink-0 items-center rounded-full border border-amber-400/45 bg-amber-400/15 px-1.5 py-0 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-700 dark:text-amber-300">
                                          OP
                                        </span>
                                      )}
                                    </span>
                                    <div className="flex flex-shrink-0 items-center gap-1.5 font-post-mono text-xs tabular-nums">
                                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                                        {formatSatsAbbreviated(entry.sats)} sats
                                      </span>
                                      <ChevronDown
                                        aria-hidden="true"
                                        className={cn(
                                          "h-3 w-3 flex-shrink-0 text-muted-foreground transition-transform duration-200",
                                          isExpanded && "rotate-180",
                                        )}
                                      />
                                    </div>
                                  </div>
                                  <div className="relative mt-1 h-1 overflow-hidden rounded-full bg-foreground/10 dark:bg-white/10">
                                    <div
                                      className="absolute inset-y-0 left-0 rounded-full bg-[hsl(var(--gold))] transition-[width] duration-300"
                                      style={{ width: `${Math.min(Math.max(share, 0), 100)}%` }}
                                    />
                                  </div>
                                </div>
                              </div>

                              <div
                                className="lock-terminal-panel"
                                data-open={isExpanded ? "true" : "false"}
                                aria-hidden={!isExpanded}
                                inert={!isExpanded ? true : undefined}
                              >
                                <div>
                                  <div className="mb-1.5 ml-7 mr-1.5 mt-1 space-y-1 border-l border-amber-500/35 pl-2.5">
                                    {entry.locks.map((lock) => {
                                      const blocksRemaining = Math.max(
                                        0,
                                        lock.unlock_height - blockHeight,
                                      );
                                      return (
                                        <div
                                          key={lock.txid}
                                          title={`${lock.sats_amount.toLocaleString()} sats · ${blocksRemaining.toLocaleString()} ${blocksRemaining === 1 ? "block" : "blocks"} left · unlock #${lock.unlock_height.toLocaleString()}`}
                                          className="flex items-center justify-between gap-2 rounded-lg border border-foreground/10 bg-white/55 px-2.5 py-1.5 font-post-mono text-[11px] tabular-nums dark:border-white/10 dark:bg-black/30"
                                        >
                                          <span className="shrink-0 font-semibold text-foreground">
                                            {formatSatsAbbreviated(lock.sats_amount)} sats
                                          </span>
                                          <span className="truncate text-muted-foreground">
                                            {blocksRemaining.toLocaleString()} blks
                                          </span>
                                          <a
                                            href={`https://bananablocks.com/tx/${lock.txid}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={stopPropagation}
                                            title={`View ${lock.txid} on BananaBlocks (unlock #${lock.unlock_height.toLocaleString()})`}
                                            className="inline-flex shrink-0 items-center gap-1 text-muted-foreground transition-colors hover:text-amber-700 dark:hover:text-amber-300"
                                          >
                                            <span>
                                              {formatShortTxid(lock.txid, {
                                                headChars: 4,
                                                tailChars: 4,
                                              })}
                                            </span>
                                            <ExternalLink className="h-2.5 w-2.5" />
                                          </a>
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Right - Copy Link */}
        <div className="flex items-center min-w-[48px] justify-end">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 rounded-full hover:bg-muted/80 transition-colors group"
            onClick={handleCopyLink}
            title="Copy post link"
          >
            <Link2 className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground transition-colors" />
          </Button>
        </div>
      </div>
    );
  },
);

PostActions.displayName = "PostActions";
