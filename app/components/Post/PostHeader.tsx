import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import React from "react";
import { Button } from "@/app/components/ui/button";
import { wocAddressUrl, wocTxUrl } from "@/app/lib/explorer";
import {
  formatProfileDisplayName,
  isBapIdLikeUsername,
} from "@/app/lib/display-username";
import { shortenAddress } from "@/app/lib/overlay/address";
import { profilePath } from "@/app/lib/profile-path";
import { formatShortTxid, formatTimeAgo } from "@/app/lib/utils";
import type { PostProps } from "./postTypes";

type PostHeaderProps = {
  post: PostProps["post"]; // Use the nested post type from PostProps
  currentBlockHeight?: number;
};

function formatBlocksOnChain(
  postBlockHeight: number | null | undefined,
  currentBlockHeight?: number
): string | null {
  if (postBlockHeight === 0 || postBlockHeight === null) {
    return "0 blocks";
  }
  if (
    typeof postBlockHeight === "number" &&
    postBlockHeight > 0 &&
    typeof currentBlockHeight === "number" &&
    currentBlockHeight > 0
  ) {
    const blocks = Math.max(1, currentBlockHeight - postBlockHeight + 1);
    return `${blocks.toLocaleString()} ${blocks === 1 ? "block ago" : "blocks ago"}`;
  }
  return null;
}

/**
 * Displays the header info of a post (username, verification status, block age)
 * and a share button. Avatar is rendered by the parent component.
 */
  export const PostHeader = React.memo(({ post, currentBlockHeight }: PostHeaderProps) => {
    const router = useRouter();
    const pathname = usePathname();
    const profile = post.profile;
    const authorAddress = post.author_address || post.wallet_address || null;
    const hasProfilePage = Boolean(profile?.bap_id || post.user_id);
    const profileLink = hasProfilePage
      ? profilePath({
        bap_id: profile?.bap_id,
        username: profile?.username,
        user_id: post.user_id,
      })
      : null;
    const displayName = formatProfileDisplayName(profile?.username, {
      bapId: profile?.bap_id,
      fallback:
        profile?.bap_id ||
        (authorAddress ? shortenAddress(authorAddress) : "") ||
        (post.user_id ? `User ${post.user_id.substring(0, 6)}...` : "Anonymous"),
    });
    const hasBapName = Boolean(
      profile?.username && !isBapIdLikeUsername(profile.username, profile?.bap_id)
    );
    const titleName =
      profile?.username || profile?.bap_id || authorAddress || displayName;
    const isClickable = Boolean(profileLink || authorAddress);
    const xLink = hasProfilePage && profile?.username
      ? `https://x.com/${profile.username}`
      : undefined;
    const shortTxid = formatShortTxid(post.txid, { headChars: 6, tailChars: 6 });
    const isTxDetailPage =
      pathname?.startsWith("/tx/") && pathname?.split("/")[2] === post.txid;
    const minedAt = new Date(post.created_at).toLocaleString();
    const blockHeight = post.block_height;
    const isUnconfirmed = blockHeight === 0 || blockHeight === null;
    const hasBlockInfo =
      (typeof blockHeight === "number" && blockHeight > 0) || isUnconfirmed;
    const blockAgeLabel =
      formatBlocksOnChain(blockHeight, currentBlockHeight) ??
      formatTimeAgo(post.created_at);

    const handleUsernameClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (profileLink) {
        router.push(profileLink);
        return;
      }
      if (authorAddress) {
        window.open(wocAddressUrl(authorAddress), "_blank", "noopener,noreferrer");
      }
    };

    const handleTimestampClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      window.open(wocTxUrl(post.txid), "_blank", "noopener,noreferrer");
    };

    const handleXBadgeClick = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (xLink) {
        window.open(xLink, "_blank", "noopener,noreferrer");
      }
    };

    return (
      <div className="flex items-center justify-between w-full font-post-sans">
        {/* Left: Name + badge + dot + time */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <span
              className={`font-nordwand font-bold text-[16px] tracking-[0.005em] truncate${isClickable ? " hover:underline cursor-pointer" : ""
                }`}
              onClick={handleUsernameClick}
              title={
                authorAddress && !profileLink
                  ? `View ${authorAddress} on Whatsonchain`
                  : titleName
              }
            >
              {displayName}
            </span>
            {hasBapName && (
              <Image
                src="/icons/orange-verified.svg"
                alt="Verified"
                title="Verified BAP profile"
                width={15}
                height={15}
                className="inline-block align-middle flex-shrink-0"
              />
            )}
            <span className="text-sm text-muted-foreground/80">·</span>
            <span
              className="group/time relative inline-flex flex-shrink-0 cursor-pointer text-sm tabular-nums text-muted-foreground transition-colors hover:text-foreground"
              onClick={handleTimestampClick}
            >
              {blockAgeLabel}
              <span
                role="tooltip"
                className="pointer-events-none absolute left-1/2 top-[calc(100%+6px)] z-50 w-max max-w-[240px] -translate-x-1/2 scale-95 rounded-lg border border-border/70 bg-popover/95 px-2.5 py-1.5 text-left opacity-0 shadow-lg shadow-black/10 backdrop-blur-md transition-[opacity,transform] duration-100 ease-out group-hover/time:scale-100 group-hover/time:opacity-100 dark:shadow-black/40"
              >
                {hasBlockInfo ? (
                  <>
                    <span
                      className={`block font-post-mono text-[11px] font-medium tabular-nums tracking-wide ${isUnconfirmed
                          ? "text-amber-600 dark:text-amber-300"
                          : "text-foreground"
                        }`}
                    >
                      {isUnconfirmed
                        ? "Unconfirmed"
                        : `Block ${Number(blockHeight).toLocaleString()}`}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-muted-foreground">
                      {minedAt}
                    </span>
                  </>
                ) : (
                  <span className="block text-[11px] text-muted-foreground">
                    {minedAt}
                  </span>
                )}
              </span>
            </span>
          </div>
        </div>
        {/* Right: short txid button */}
        <div className="flex-shrink-0">
          <Button
            variant="ghost"
            className="h-6 px-2 font-post-mono tabular-nums text-xs text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 hover:bg-amber-400/10 transition-colors group"
            onClick={(e) => {
              e.stopPropagation();
              if (isTxDetailPage) {
                window.open(wocTxUrl(post.txid), "_blank", "noopener,noreferrer");
              } else {
                router.push(`/tx/${post.txid}`);
              }
            }}
            title={isTxDetailPage ? "View on Whatsonchain" : "Open post"}
            aria-label={isTxDetailPage ? "View on Whatsonchain" : "Open post"}
          >
            {shortTxid}
          </Button>
        </div>
      </div>
    );
  });

  PostHeader.displayName = "PostHeader";
