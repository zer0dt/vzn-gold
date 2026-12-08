"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, X } from "lucide-react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import React, { useEffect, useRef, useState } from "react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/app/components/ui/avatar";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/app/components/ui/sheet";
import { Textarea } from "@/app/components/ui/textarea";
import { useAuth } from "@/app/contexts/AuthContext";
import { useBlockHeightContext } from "@/app/contexts/BlockHeightContext";
import { useBapMediaSrc } from "@/app/hooks/use-bap-media-src";
import { toast } from "@/app/hooks/use-toast";
import { useWallet } from "@/app/hooks/use-wallet";
import { signContentWithActiveWallet } from "@/app/lib/aip-signer";
import {
  formatProfileDisplayName,
  isBapIdLikeUsername,
} from "@/app/lib/display-username";
import { bananaBlocksTxUrl } from "@/app/lib/explorer";
import { profilePath } from "@/app/lib/profile-path";
import {
  formatImageSize,
  getPostImageUrl,
  POST_IMAGE_INPUT_ACCEPT,
  preparePostImage,
  type PreparedPostImage,
} from "@/app/lib/post-image-utils";
import { replyQueryKeys } from "@/app/lib/query-keys";
import { syncReplyCountAcrossPostCaches } from "@/app/lib/posts";
import {
  cn,
  formatPublicKey,
  formatShortTxid,
  formatTimeAgo,
} from "@/app/lib/utils";

type Reply = {
  txid: string;
  post_txid: string;
  user_id: string | null;
  content: string;
  has_image?: boolean;
  hasImage?: boolean;
  created_at: string;
  block_height?: number | null;
  author_address?: string | null;
  profile?: {
    username?: string | null;
    avatar_url?: string | null;
    bap_id?: string | null;
  } | null;
};

function formatBlocksOnChain(
  replyBlockHeight: number | null | undefined,
  currentBlockHeight?: number,
): string | null {
  if (replyBlockHeight === 0 || replyBlockHeight === null) {
    return "0 blocks";
  }
  if (
    typeof replyBlockHeight === "number" &&
    replyBlockHeight > 0 &&
    typeof currentBlockHeight === "number" &&
    currentBlockHeight > 0
  ) {
    const blocks = Math.max(1, currentBlockHeight - replyBlockHeight + 1);
    return `${blocks.toLocaleString()} ${blocks === 1 ? "block" : "blocks"}`;
  }
  return null;
}

type CommentSheetProps = {
  isOpen: boolean;
  onClose: () => void;
  postTxid: string;
  ownerUserId: string;
  ownerBapId?: string | null;
  ownerUsername?: string | null;
  onReplyAdded?: () => void;
  inline?: boolean;
};

function ReplyItem({
  reply,
  isOp,
  currentBlockHeight,
}: {
  reply: Reply;
  isOp: boolean;
  currentBlockHeight?: number;
}) {
  const router = useRouter();
  const avatarSrc = useBapMediaSrc(reply.profile?.avatar_url);
  const href = profilePath({ bap_id: reply.profile?.bap_id });
  const displayName = formatProfileDisplayName(reply.profile?.username, {
    bapId: reply.profile?.bap_id,
    fallback:
      reply.profile?.bap_id ||
      (reply.user_id ? formatPublicKey(reply.user_id) : "Anon"),
  });
  const hasBapName = Boolean(
    reply.profile?.username &&
    !isBapIdLikeUsername(reply.profile.username, reply.profile?.bap_id),
  );
  const blockAgeLabel =
    formatBlocksOnChain(reply.block_height, currentBlockHeight) ??
    formatTimeAgo(reply.created_at);
  const minedAt = new Date(reply.created_at).toLocaleString();
  const isUnconfirmed = reply.block_height === 0 || reply.block_height === null;
  const hasBlockInfo =
    (typeof reply.block_height === "number" && reply.block_height > 0) ||
    isUnconfirmed;

  return (
    <div className="flex gap-3">
      <Avatar
        className={`h-10 w-10 flex-shrink-0 bg-muted ring-1 ring-border/60${href ? " cursor-pointer" : ""}`}
        onClick={() => {
          if (href) router.push(href);
        }}
      >
        {avatarSrc ? (
          <AvatarImage src={avatarSrc} alt={displayName} />
        ) : (
          <>
            <AvatarImage
              src="/default-avy.png"
              alt="Default Avatar"
              className="transition-opacity duration-200 dark:opacity-0"
            />
            <AvatarImage
              src="/default-avy.png"
              alt="Default Avatar"
              className="absolute inset-0 opacity-0 transition-opacity duration-200 dark:opacity-100"
            />
          </>
        )}
        <AvatarFallback>
          {displayName.charAt(0)?.toUpperCase() || "U"}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="flex w-full items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`truncate font-nordwand text-[15px] font-bold tracking-[0.005em] text-foreground${href ? " cursor-pointer hover:underline" : ""}`}
              onClick={() => {
                if (href) router.push(href);
              }}
            >
              {displayName}
            </span>
            {hasBapName && (
              <Image
                src="/icons/orange-verified.svg"
                alt="Verified"
                title="Verified BAP profile"
                width={14}
                height={14}
                className="inline-block align-middle flex-shrink-0"
              />
            )}
            {isOp && (
              <span className="inline-flex items-center rounded-full border border-amber-400/40 bg-amber-400/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.12em] text-amber-600 dark:text-amber-300">
                OP
              </span>
            )}
            <span className="text-xs text-muted-foreground/80">·</span>
            <a
              href={bananaBlocksTxUrl(reply.txid)}
              target="_blank"
              rel="noopener noreferrer"
              title={
                hasBlockInfo
                  ? isUnconfirmed
                    ? `Unconfirmed · ${minedAt}`
                    : `Block ${Number(reply.block_height).toLocaleString()} · ${minedAt}`
                  : minedAt
              }
              className="flex-shrink-0 text-xs tabular-nums text-muted-foreground hover:text-foreground"
            >
              {blockAgeLabel}
            </a>
          </div>
          <a
            href={bananaBlocksTxUrl(reply.txid)}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-2 flex-shrink-0 font-post-mono text-[11px] tabular-nums text-muted-foreground/70 transition-colors hover:text-amber-500 dark:hover:text-amber-300"
            title={`View on BananaBlocks: ${reply.txid}`}
          >
            {formatShortTxid(reply.txid)}
          </a>
        </div>
        <p className="mt-1 font-nordwand text-[15px] font-normal leading-snug text-foreground/90">
          {reply.content}
        </p>
        {(() => {
          const imageUrl = getPostImageUrl({
            txid: reply.txid,
            content: reply.content,
            hasImage: reply.hasImage ?? reply.has_image,
          });

          if (!imageUrl) {
            return null;
          }

          return (
            <div className="mt-2 overflow-hidden rounded-2xl border border-border/60">
              <Image
                src={imageUrl}
                alt="Reply attachment"
                width={900}
                height={506}
                className="max-h-80 w-full object-cover"
                unoptimized
              />
            </div>
          );
        })()}
      </div>
    </div>
  );
}

// Add this to store comment drafts by post ID
const commentDrafts = new Map<string, string>();
const walletToastCooldowns = new Map<string, number>();

export default function CommentSheet({
  isOpen,
  onClose,
  postTxid,
  ownerUserId,
  ownerBapId,
  ownerUsername,
  onReplyAdded,
  inline = false,
}: CommentSheetProps) {
  const { user } = useAuth();
  const { blockHeight } = useBlockHeightContext();
  const { isWalletReady, profileUsername, profileAvatarUrl } = useWallet();
  const viewerAvatarSrc = useBapMediaSrc(profileAvatarUrl);

  // Show toast when sheet opens without wallet (skip for inline tx-page view)
  React.useEffect(() => {
    if (!inline && isOpen && user && !isWalletReady) {
      const toastKey = `${user.id}:${postTxid}`;
      const now = Date.now();
      const lastShownAt = walletToastCooldowns.get(toastKey) ?? 0;

      if (now - lastShownAt < 1500) {
        return;
      }

      walletToastCooldowns.set(toastKey, now);
      toast({
        title: "Basket Required",
        description: "Unlock basket to reply",
        duration: 2000,
      });
    }
  }, [inline, isOpen, user, isWalletReady, postTxid]);

  // Initialize comment from stored draft if available
  const [comment, setComment] = useState(
    () => commentDrafts.get(postTxid) || "",
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isImageProcessing, setIsImageProcessing] = useState(false);
  const [selectedImage, setSelectedImage] = useState<PreparedPostImage | null>(null);
  const [isRemovingImage, setIsRemovingImage] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isInlineExpanded, setIsInlineExpanded] = useState(false);
  const commentsContainerRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement>(null);
  const removeImageTimerRef = useRef<number | null>(null);
  const queryClient = useQueryClient();

  const isComposerActive =
    isInlineExpanded ||
    comment.length > 0 ||
    Boolean(selectedImage) ||
    isSubmitting;

  // Extract the query function to avoid duplication
  const fetchRepliesWithProfiles = async () => {
    const response = await fetch(
      `/api/replies?post_txid=${postTxid}&with_profiles=true`,
    );
    if (!response.ok) {
      throw new Error("Failed to fetch replies");
    }
    const result = await response.json();
    return result.replies || [];
  };

  // Overlay threads can grow after the first fetch, so a long staleTime would
  // keep an empty result around. Refetch on every open; keep a short stale
  // window for rapid close/reopen.
  const { data: replies = [], isLoading } = useQuery({
    queryKey: replyQueryKeys.byPost(postTxid),
    queryFn: fetchRepliesWithProfiles,
    enabled: inline || isOpen,
    staleTime: 15_000,
    gcTime: 1000 * 60 * 30, // 30 minutes
    refetchOnMount: "always",
    retry: 3,
    retryDelay: (attemptIndex: number) =>
      Math.min(1000 * 2 ** attemptIndex, 10000), // Exponential backoff
  });

  // Newest reply is first, so keep the top of the thread in view.
  useEffect(() => {
    if (commentsContainerRef.current) {
      commentsContainerRef.current.scrollTop = 0;
    }
  }, [replies]);

  // Auto-grow inline reply textarea smoothly just like PostSheet
  useEffect(() => {
    const el = inlineTextareaRef.current;
    if (!inline || !el) return;
    const hasVisibleImage = Boolean(selectedImage && !isRemovingImage);
    const minHeight = isComposerActive
      ? hasVisibleImage
        ? 40
        : 56
      : 36;
    const maxHeight = 240;
    el.style.height = "auto";
    const nextHeight =
      comment.length === 0
        ? minHeight
        : Math.min(Math.max(el.scrollHeight, minHeight), maxHeight);
    el.style.height = `${nextHeight}px`;
  }, [inline, comment, isComposerActive, selectedImage, isRemovingImage]);

  useEffect(() => {
    return () => {
      if (removeImageTimerRef.current !== null) {
        window.clearTimeout(removeImageTimerRef.current);
      }
      if (selectedImage?.previewUrl) {
        URL.revokeObjectURL(selectedImage.previewUrl);
      }
    };
  }, [selectedImage?.previewUrl]);

  // Save comment draft when changing
  const handleCommentChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value;
    setComment(newValue);
    commentDrafts.set(postTxid, newValue);
  };

  const handleImageSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    if (removeImageTimerRef.current !== null) {
      window.clearTimeout(removeImageTimerRef.current);
      removeImageTimerRef.current = null;
    }
    setIsRemovingImage(false);
    setImageError(null);
    setIsImageProcessing(true);

    try {
      const preparedImage = await preparePostImage(file);
      setSelectedImage((previousImage) => {
        if (previousImage?.previewUrl) {
          URL.revokeObjectURL(previousImage.previewUrl);
        }
        return preparedImage;
      });
    } catch (error) {
      setImageError(error instanceof Error ? error.message : "Could not prepare image.");
      if (imageInputRef.current) {
        imageInputRef.current.value = "";
      }
    } finally {
      setIsImageProcessing(false);
    }
  };

  const handleRemoveImage = () => {
    if (!selectedImage || isRemovingImage) return;
    setIsRemovingImage(true);
    setImageError(null);
    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
    const urlToRevoke = selectedImage.previewUrl;
    removeImageTimerRef.current = window.setTimeout(() => {
      removeImageTimerRef.current = null;
      if (urlToRevoke) {
        URL.revokeObjectURL(urlToRevoke);
      }
      setSelectedImage(null);
      setIsRemovingImage(false);
    }, 220);
  };

  const resetImageState = () => {
    if (removeImageTimerRef.current !== null) {
      window.clearTimeout(removeImageTimerRef.current);
      removeImageTimerRef.current = null;
    }
    if (selectedImage?.previewUrl) {
      URL.revokeObjectURL(selectedImage.previewUrl);
    }
    setIsRemovingImage(false);
    setSelectedImage(null);
    setImageError(null);
    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
  };

  const handleSubmit = async () => {
    const finalComment = comment.trim();
    const imagePayload = selectedImage
      ? {
        dataBase64: selectedImage.dataBase64,
        mediaType: selectedImage.mediaType,
        size: selectedImage.size,
      }
      : undefined;

    if ((!finalComment && !imagePayload) || isSubmitting || !user) {
      if (!user) {
        toast({
          title: "Login Required",
          description: "Please login to reply",
          variant: "default",
        });
      }
      return;
    }
    if (!isWalletReady) {
      toast({
        title: "Basket Required",
        description: "Unlock basket to reply",
        duration: 2000,
      });
      return;
    }
    try {
      setIsSubmitting(true);

      // Generate AIP signature via builtin WIF or BRC-100 wallet
      const aipData = await signContentWithActiveWallet(
        finalComment,
        postTxid,
        imagePayload,
        "reply"
      );
      const aipSignature = aipData?.signature;
      const aipSignatures = aipData?.signatures;
      const signerAddress = aipData?.address;

      if (!aipSignature || !aipSignatures?.length || !signerAddress) {
        toast({
          title: "Signing failed",
          description:
            "Could not sign with your wallet. Unlock or connect your wallet and try again.",
          variant: "destructive",
        });
        setIsSubmitting(false);
        return;
      }

      // Call server-side API to sign and broadcast the reply transaction
      // This keeps the APP_PAYMENT_KEY secure on the server
      const signResponse = await fetch("/api/sign-and-pay", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          content: comment,
          type: "reply",
          replyToTxid: postTxid,
          image: imagePayload,
          aipSignature,
          aipSignatures,
          signerAddress,
        }),
      });

      if (!signResponse.ok) {
        const error = await signResponse.json();
        console.error("Sign and pay error:", error);
        throw new Error(error.error || "Failed to create reply");
      }

      const { txid } = await signResponse.json();

      const newReply: Reply = {
        txid,
        post_txid: postTxid,
        user_id: null,
        author_address: signerAddress,
        content: finalComment,
        has_image: Boolean(imagePayload),
        created_at: new Date().toISOString(),
        profile: {
          username: profileUsername,
          avatar_url: profileAvatarUrl,
          bap_id: user.bapId,
        },
      };

      // Drop an in-flight thread fetch so it cannot land afterward and
      // replace this row with the list from before the reply existed.
      await queryClient.cancelQueries({
        queryKey: replyQueryKeys.byPost(postTxid),
      });

      queryClient.setQueryData<Reply[]>(
        replyQueryKeys.byPost(postTxid),
        (oldData) => {
          const currentReplies = oldData || [];
          if (currentReplies.some((reply) => reply.txid === txid)) {
            return currentReplies;
          }
          return [newReply, ...currentReplies];
        },
      );

      syncReplyCountAcrossPostCaches(queryClient, postTxid);

      // Refresh from the overlay, but keep this name and avatar if that
      // read has not resolved the BAP identity yet.
      void fetchRepliesWithProfiles()
        .then((fresh: Reply[]) => {
          queryClient.setQueryData<Reply[]>(
            replyQueryKeys.byPost(postTxid),
            (current) => {
              const local = current ?? [];
              const localByTxid = new Map(local.map((reply) => [reply.txid, reply]));
              const seen = new Set<string>();
              const merged: Reply[] = fresh.map((reply) => {
                seen.add(reply.txid);
                const previous = localByTxid.get(reply.txid);
                const serverProfile = reply.profile;
                const localProfile = previous?.profile;
                return {
                  ...reply,
                  profile: {
                    username:
                      serverProfile?.bap_id && serverProfile.username
                        ? serverProfile.username
                        : localProfile?.username || serverProfile?.username || null,
                    avatar_url:
                      serverProfile?.avatar_url || localProfile?.avatar_url || null,
                    bap_id: serverProfile?.bap_id || localProfile?.bap_id || null,
                  },
                };
              });
              for (const reply of local) {
                if (!seen.has(reply.txid)) merged.push(reply);
              }
              return merged.sort((a, b) => {
                const ha = typeof a.block_height === "number" && a.block_height > 0 ? a.block_height : Number.MAX_SAFE_INTEGER;
                const hb = typeof b.block_height === "number" && b.block_height > 0 ? b.block_height : Number.MAX_SAFE_INTEGER;
                return hb - ha || Date.parse(b.created_at) - Date.parse(a.created_at);
              });
            },
          );
        })
        .catch(() => {
          // The optimistic row stays until the next open.
        });

      // Reset form
      setComment("");
      resetImageState();
      setIsInlineExpanded(false);
      commentDrafts.delete(postTxid);
      onReplyAdded?.();
    } catch (error) {
      console.error("Error submitting reply:", error);
      // Show error to user
      toast({
        title: "Error posting reply",
        description: (error as Error).message,
        variant: "destructive",
      });
    } finally {
      setIsSubmitting(false);
    }
  };
  const PRIMARY_CTA =
    "inline-flex items-center justify-center gap-2 rounded-full border-2 border-amber-400 bg-inherit px-6 py-3 text-sm font-semibold text-foreground transition-colors duration-200 ease-in-out animate-pulse-orange hover:bg-amber-400/10 focus:outline-none focus-visible:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-60";

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      resetImageState();
      onClose();
    }
  };

  const repliesList = (
    <div className="space-y-5 pb-3">
      {isLoading ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : replies.length === 0 ? (
        <div className="py-8 text-center font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
          No replies yet
        </div>
      ) : (
        replies.map((reply: Reply) => (
          <ReplyItem
            key={reply.txid}
            reply={reply}
            currentBlockHeight={blockHeight}
            isOp={
              (Boolean(ownerUserId) && reply.user_id === ownerUserId) ||
              (Boolean(ownerBapId) &&
                reply.profile?.bap_id === ownerBapId)
            }
          />
        ))
      )}
    </div>
  );

  const composer = (
    <div
      className={
        inline
          ? "relative border-b border-border/60 bg-card px-4 py-4 font-post-sans"
          : "relative border-t border-border/60 bg-background/60 px-6 pb-6 pt-4 font-post-sans backdrop-blur"
      }
    >
      <Textarea
        id={inline ? "inline-reply-textarea" : undefined}
        placeholder={selectedImage ? "Add a caption…" : "Write a reply…"}
        value={comment}
        onChange={handleCommentChange}
        className="min-h-[84px] resize-none rounded-xl border-border/70 bg-background/70 font-nordwand font-normal backdrop-blur focus-visible:border-amber-400/60 focus-visible:ring-amber-400/30"
        disabled={!user || !isWalletReady}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
      />
      <input
        ref={imageInputRef}
        type="file"
        accept={POST_IMAGE_INPUT_ACCEPT}
        className="hidden"
        onChange={handleImageSelect}
        disabled={isSubmitting || isImageProcessing || !user || !isWalletReady}
      />

      {selectedImage && (
        <div className="mt-3 overflow-hidden rounded-xl border border-border/60 bg-background/60">
          <div className="relative flex max-h-48 items-center justify-center bg-muted/30 p-2">
            <Image
              src={selectedImage.previewUrl}
              alt="Selected reply attachment"
              width={selectedImage.width}
              height={selectedImage.height}
              className="block h-auto max-h-44 w-auto max-w-full rounded-xl ring-1 ring-black/10 drop-shadow-[0_2px_10px_rgba(0,0,0,0.18)]"
              unoptimized
            />
            <span className="absolute right-2 top-2">
              <button
                type="button"
                onClick={handleRemoveImage}
                className="vzn-liquid-glass-btn inline-flex h-7 w-7 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 disabled:pointer-events-none disabled:opacity-50"
                aria-label="Remove selected image"
                disabled={isSubmitting}
              >
                <X className="h-4 w-4" />
              </button>
            </span>
          </div>
          <div className="border-t border-border/60 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
            {selectedImage.mediaType.replace("image/", "")} · {formatImageSize(selectedImage.size)} / 1 MB
          </div>
        </div>
      )}

      {imageError && (
        <p className="mt-2 text-sm text-destructive">{imageError}</p>
      )}

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          disabled={isSubmitting || isImageProcessing || !user || !isWalletReady}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-amber-400/10 hover:text-amber-600 disabled:pointer-events-none disabled:opacity-60 dark:hover:text-amber-300"
          aria-label="Add image"
          title="Add image"
        >
          {isImageProcessing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ImagePlus className="h-4 w-4" />
          )}
        </button>
        <button
          type="button"
          onClick={handleSubmit}
          disabled={
            isSubmitting ||
            isImageProcessing ||
            !user ||
            !isWalletReady ||
            (!comment.trim() && !selectedImage)
          }
          className={`${PRIMARY_CTA} min-w-[120px] sm:min-w-[180px]`}
        >
          <span className="flex items-center justify-center gap-2">
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Reply"
            )}
          </span>
        </button>
      </div>
    </div>
  );

  if (inline) {
    return (
      <div className="border-t border-foreground/10 dark:border-white/10 font-post-sans">
        {/* X-style inline reply composer (mirrors PostSheet typography & polish) */}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
          className="border-b border-foreground/10 px-4 py-3.5 dark:border-white/10"
          onFocus={() => setIsInlineExpanded(true)}
          onBlur={(event) => {
            if (
              !event.currentTarget.contains(event.relatedTarget as Node | null) &&
              !comment.trim() &&
              !selectedImage &&
              !isSubmitting
            ) {
              setIsInlineExpanded(false);
            }
          }}
        >
          {ownerUsername && (
            <div
              aria-hidden={!isComposerActive}
              className={cn(
                "grid pl-[52px] transition-[grid-template-rows,opacity,margin] duration-200 ease-out motion-reduce:transition-none",
                isComposerActive
                  ? "mb-1.5 grid-rows-[1fr] opacity-100"
                  : "pointer-events-none mb-0 grid-rows-[0fr] opacity-0",
              )}
            >
              <div className="overflow-hidden">
                <p className="truncate text-[13px] text-muted-foreground">
                  Replying to{" "}
                  <span className="font-medium text-amber-700 dark:text-amber-300">
                    {ownerUsername}
                  </span>
                </p>
              </div>
            </div>
          )}

          <div
            className={cn(
              "flex gap-3",
              isComposerActive ? "items-start" : "items-center",
            )}
          >
            <Avatar
              className={cn(
                "h-10 w-10 flex-shrink-0 bg-muted ring-1 ring-foreground/10 dark:ring-white/15",
                isComposerActive && "mt-0.5",
              )}
            >
              {viewerAvatarSrc ? (
                <AvatarImage src={viewerAvatarSrc} alt={profileUsername || "You"} />
              ) : (
                <AvatarImage src="/default-avy.png" alt="Avatar" />
              )}
              <AvatarFallback>
                {(profileUsername?.charAt(0) || "U").toUpperCase()}
              </AvatarFallback>
            </Avatar>

            <div className="min-w-0 flex-1">
              <div
                className={cn(
                  "flex gap-3",
                  isComposerActive ? "items-start" : "items-center",
                )}
              >
                <Textarea
                  ref={inlineTextareaRef}
                  id="inline-reply-textarea"
                  placeholder={selectedImage ? "Add a caption…" : "Post your reply"}
                  value={comment}
                  onChange={handleCommentChange}
                  rows={1}
                  className={cn(
                    "w-full resize-none rounded-none border-0 bg-transparent px-0 font-nordwand text-[17px] leading-relaxed font-normal text-foreground shadow-none placeholder:text-muted-foreground/75 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0",
                    isComposerActive
                      ? selectedImage && !isRemovingImage
                        ? "min-h-[40px] py-1"
                        : "min-h-[56px] py-1"
                      : "min-h-[36px] overflow-hidden py-1.5",
                  )}
                  style={{
                    WebkitAppearance: "none",
                    WebkitTapHighlightColor: "transparent",
                    fontSize: "17px",
                  }}
                  maxLength={2000}
                  disabled={!user || !isWalletReady || isSubmitting}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />

                {!isComposerActive && (
                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={
                      isSubmitting ||
                      isImageProcessing ||
                      !user ||
                      !isWalletReady ||
                      (!comment.trim() && !selectedImage)
                    }
                    className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active inline-flex h-9 min-w-[78px] shrink-0 items-center justify-center rounded-full px-5 text-sm font-semibold text-amber-800 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-45 dark:text-amber-300 dark:hover:text-amber-200"
                  >
                    Reply
                  </button>
                )}
              </div>

              <input
                ref={imageInputRef}
                type="file"
                accept={POST_IMAGE_INPUT_ACCEPT}
                className="hidden"
                onChange={handleImageSelect}
                disabled={isSubmitting || isImageProcessing || !user || !isWalletReady}
              />

              {selectedImage && (
                <div
                  className={cn(
                    "mt-2 grid transition-[grid-template-rows,opacity,transform] duration-200 ease-out motion-reduce:transition-none",
                    isRemovingImage
                      ? "grid-rows-[0fr] opacity-0 scale-[0.97]"
                      : "grid-rows-[1fr] opacity-100 scale-100 animate-in fade-in zoom-in-[0.98] duration-200",
                  )}
                >
                  <div className="overflow-hidden">
                    <div className="relative inline-block max-w-full overflow-hidden rounded-2xl ring-1 ring-black/10 dark:ring-white/15 shadow-sm">
                      <Image
                        src={selectedImage.previewUrl}
                        alt="Selected reply attachment"
                        width={selectedImage.width}
                        height={selectedImage.height}
                        className="block h-auto max-h-[300px] w-auto max-w-full object-contain"
                        unoptimized
                      />
                      <button
                        type="button"
                        onClick={handleRemoveImage}
                        className="absolute right-2.5 top-2.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-white backdrop-blur-md transition-colors hover:bg-black/85 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 disabled:pointer-events-none disabled:opacity-50"
                        aria-label="Remove selected image"
                        disabled={isSubmitting || isRemovingImage}
                      >
                        <X className="h-4 w-4" />
                      </button>
                      <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full bg-black/65 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.12em] text-white/90 backdrop-blur-md">
                        {selectedImage.mediaType.replace("image/", "")} · {formatImageSize(selectedImage.size)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {imageError && (
                <p className="mt-1.5 text-sm text-destructive">{imageError}</p>
              )}

              <div
                aria-hidden={!isComposerActive}
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
                  isComposerActive
                    ? "grid-rows-[1fr] opacity-100"
                    : "pointer-events-none grid-rows-[0fr] opacity-0",
                )}
              >
                <div className="overflow-hidden">
                  <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-foreground/[0.08] pt-2.5 dark:border-white/[0.09]">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        tabIndex={isComposerActive ? 0 : -1}
                        onClick={() => imageInputRef.current?.click()}
                        disabled={isSubmitting || isImageProcessing || !user || !isWalletReady}
                        className="-ml-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-white/60 hover:text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-50 dark:text-muted-foreground dark:hover:bg-white/[0.08] dark:hover:text-amber-300"
                        aria-label="Add image"
                        title="Add image"
                      >
                        {isImageProcessing ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <ImagePlus className="h-4 w-4" />
                        )}
                      </button>
                      {comment.length > 0 && (
                        <span className="font-mono text-[10px] tabular-nums uppercase tracking-[0.14em] text-muted-foreground">
                          {comment.length}/2000
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      tabIndex={isComposerActive ? 0 : -1}
                      onClick={handleSubmit}
                      disabled={
                        isSubmitting ||
                        isImageProcessing ||
                        !user ||
                        !isWalletReady ||
                        (!comment.trim() && !selectedImage)
                      }
                      className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active group inline-flex h-9 min-w-[84px] shrink-0 items-center justify-center rounded-full px-5 text-sm font-semibold text-amber-800 hover:text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-45 dark:text-amber-300 dark:hover:text-amber-200"
                    >
                      <span className="pointer-events-none absolute inset-0 bg-gradient-to-r from-amber-400/0 via-amber-400/10 to-amber-400/0 opacity-0 transition-opacity group-hover:opacity-100" />
                      <span className="relative flex h-5 items-center justify-center">
                        {isSubmitting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <span>Reply</span>
                        )}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Edge-to-edge replies thread */}
        <div ref={commentsContainerRef}>
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          ) : replies.length === 0 ? (
            <div className="py-6 text-center font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground/80">
              No replies yet
            </div>
          ) : (
            <div className="divide-y divide-foreground/10 dark:divide-white/10">
              {replies.map((reply: Reply) => (
                <div
                  key={reply.txid}
                  className="px-4 py-3 transition-colors hover:bg-white/35 dark:hover:bg-white/5"
                >
                  <ReplyItem
                    reply={reply}
                    currentBlockHeight={blockHeight}
                    isOp={
                      (Boolean(ownerUserId) && reply.user_id === ownerUserId) ||
                      (Boolean(ownerBapId) &&
                        reply.profile?.bap_id === ownerBapId)
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <Sheet open={isOpen} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        className="z-[200] mx-auto flex h-[80vh] w-full max-w-[600px] flex-col overflow-hidden rounded-t-2xl border-t border-border/60 bg-background/95 p-0 shadow-[0_0_0_1px_rgba(245,158,11,0.2),0_-20px_50px_-20px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:h-[70vh]"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/60 to-transparent"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-48 -translate-x-1/2 rounded-full bg-amber-400/15 blur-3xl"
        />

        <SheetHeader className="sr-only">
          <SheetTitle>Replies</SheetTitle>
        </SheetHeader>

        <div
          className="relative mt-12 flex-1 overflow-y-auto px-6 font-post-sans"
          ref={commentsContainerRef}
        >
          {repliesList}
        </div>

        {composer}
      </SheetContent>
    </Sheet>
  );
}
