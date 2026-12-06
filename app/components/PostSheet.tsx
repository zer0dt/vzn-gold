"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import Image from 'next/image';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/app/components/ui/dialog";
import { Button } from "@/app/components/ui/button";
import { Textarea } from "@/app/components/ui/textarea";
import { Check, ImagePlus, Loader2, X } from "lucide-react";
import { useToast } from "@/app/hooks/use-toast";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import { cn } from "@/app/lib/utils";
import LinkCard from "./LinkCard";
import { useTheme } from "next-themes";
import { useAuth } from '@/app/contexts/AuthContext';
import { components as tweetComponents, tweetEmbedClassName } from './embeds/X/tweet-components';
import { SafeTweet } from './embeds/X/SafeTweet';
import { useWallet } from '@/app/hooks/use-wallet';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { Post as PostType, Profile } from '@/types';
import { signContentWithActiveWallet } from '@/app/lib/aip-signer';
import { feedQueryKeys } from '@/app/lib/query-keys';
import {
  createOptimisticPost,
  prependPostToInfiniteData,
  type MainFeedPage,
} from '@/app/lib/posts';
import {
  formatImageSize,
  POST_IMAGE_INPUT_ACCEPT,
  preparePostImage,
  type PreparedPostImage,
} from '@/app/lib/post-image-utils';
import {
  extractGenericLinkUrls,
  stripEmbeddedUrls,
} from './Post/postUtils';

const TWITTER_PATTERN =
  /https?:\/\/((?:x|twitter)\.com\/\w+\/status\/\d+)[^\s]*/gi;
const TWITTER_STATUS_URL_PATTERN =
  /https?:\/\/(?:x|twitter)\.com\/\w+\/status\/\d+[^\s]*/i;
const YOUTUBE_PATTERN =
  /https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=[^&\s]+|youtu\.be\/[^&\s]+)[^\s]*/gi;
const DEXSCREENER_PATTERN =
  /https?:\/\/(?:www\.)?dexscreener\.com\/([^/\s]+)\/([^/\s?&]+)[^\s]*/gi;

// Custom component for Twitter embeds
// Removed local TwitterEmbed definition

// Add this component near TwitterEmbed
const YouTubeEmbed = ({ url }: { url: string }) => {
  const match = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([^&\s]+)/);
  const videoId = match?.[1];

  if (!videoId) return null;

  return (
    <div className="aspect-video my-2">
      <iframe
        width="100%"
        height="100%"
        src={`https://www.youtube.com/embed/${videoId}`}
        frameBorder="0"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        className="rounded-md"
      />
    </div>
  );
};

// Add this component near TwitterEmbed and YouTubeEmbed
const DexScreenerEmbed = ({ url }: { url: string }) => {
  // Add the theme hook
  const { theme } = useTheme();

  // Clean the URL first to remove any markdown formatting
  const cleanUrl = url
    .replace(/\[([^\]]*)\]\((.*?)\)/g, "$2")
    .replace(/\]\(https?:.*$/g, ""); // Remove trailing markdown artifacts

  // Extract the chain and pair address from the URL
  const match = cleanUrl.match(/dexscreener\.com\/([^/\s]+)\/([^/\s?&]+)/);
  const chain = match?.[1];
  const pairAddress = match?.[2];

  if (!chain || !pairAddress) return null;

  // Use the current theme to determine chart theme
  const chartTheme = theme === "dark" ? "dark" : "light";

  return (
    <div className="-mx-4 sm:-mx-2 md:mx-0 pr-4 sm:pr-2 md:pr-0 bg-transparent">
      {/* Mobile view (hidden on md and up) */}
      <div
        className="md:hidden relative w-full"
        style={{ paddingBottom: "140%" }}
      >
        <iframe
          src={`https://dexscreener.com/${chain}/${pairAddress}?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartDefaultOnMobile=1&chartTheme=${chartTheme}&theme=${chartTheme}&chartStyle=1&chartType=usd&interval=5`}
          style={{
            position: "absolute",
            width: "100%",
            height: "100%",
            top: 0,
            left: 0,
            border: 0,
          }}
          className="rounded-md"
        />
      </div>

      {/* Desktop view (hidden on smaller than md) */}
      <div className="hidden md:block relative w-full h-[200px]">
        <iframe
          src={`https://dexscreener.com/${chain}/${pairAddress}?embed=1&loadChartSettings=0&trades=0&tabs=0&info=0&chartLeftToolbar=0&chartDefaultOnMobile=1&chartTheme=${chartTheme}&theme=${chartTheme}&chartStyle=1&chartType=usd&interval=5`}
          style={{ width: "100%", height: "100%", border: 0 }}
          className="rounded-md"
        />
      </div>
    </div>
  );
};

type PostStage = 'idle' | 'signing' | 'broadcasting' | 'publishing' | 'done';

const POST_STAGE_STEPS: Array<{ id: Exclude<PostStage, 'idle' | 'done'>; label: string }> = [
  { id: 'signing', label: 'Sign' },
  { id: 'broadcasting', label: 'Broadcast' },
  { id: 'publishing', label: 'Publish' },
];

const POST_STAGE_META: Record<
  Exclude<PostStage, 'idle'>,
  { status: string; buttonLabel: string; progress: number; stepIndex: number }
> = {
  signing: {
    status: 'Signing with your wallet…',
    buttonLabel: 'Signing…',
    progress: 28,
    stepIndex: 0,
  },
  broadcasting: {
    status: 'Broadcasting & indexing on-chain…',
    buttonLabel: 'Broadcasting…',
    progress: 68,
    stepIndex: 1,
  },
  publishing: {
    status: 'Publishing to feed…',
    buttonLabel: 'Publishing…',
    progress: 92,
    stepIndex: 2,
  },
  done: {
    status: 'Posted!',
    buttonLabel: 'Posted',
    progress: 100,
    stepIndex: 3,
  },
};

function containsTwitterStatusUrl(value: string): boolean {
  return TWITTER_STATUS_URL_PATTERN.test(value);
}

export default function PostSheet({
  isOpen,
  onClose,
  initialContent = "",
}: {
  isOpen: boolean;
  onClose: () => void;
  initialContent?: string;
}) {
  const [content, setContent] = useState("");
  const [isPreview, setIsPreview] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isImageProcessing, setIsImageProcessing] = useState(false);
  const [selectedImage, setSelectedImage] = useState<PreparedPostImage | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [postStage, setPostStage] = useState<PostStage>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const { toast } = useToast();
  const { user, isLoading: isAuthLoading } = useAuth();
  const queryClient = useQueryClient();
  
  const {
    ownerAddress,
    calculateUSDValue,
    isWalletReady,
    profileUsername,
    profileAvatarUrl,
  } = useWallet();
  const previewContent = useMemo(() => stripEmbeddedUrls(content), [content]);
  const previewLinkUrls = useMemo(
    () => extractGenericLinkUrls(content),
    [content]
  );

  const imageInputRef = useRef<HTMLInputElement>(null);
  const previousIsOpenRef = useRef(false);

  // Function to reset component state
  const resetState = () => {
    if (selectedImage?.previewUrl) {
      URL.revokeObjectURL(selectedImage.previewUrl);
    }
    setContent("");
    setIsPreview(false);
    setIsLoading(false);
    setIsImageProcessing(false);
    setSelectedImage(null);
    setImageError(null);
    setPostStage('idle');
    setElapsedSeconds(0);
    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
  };

  // Show toast when sheet opens without wallet
  useEffect(() => {
    if (isOpen && user && !isWalletReady) {
      toast({ description: "Unlock basket to post", duration: 2000 });
    }
  }, [isOpen, user, isWalletReady]);

  useEffect(() => {
    if (isOpen && !previousIsOpenRef.current) {
      setContent(initialContent);
      setIsPreview(containsTwitterStatusUrl(initialContent));
    }

    previousIsOpenRef.current = isOpen;
  }, [initialContent, isOpen]);

  useEffect(() => {
    let interval: number | undefined;

    if (isLoading) {
      setElapsedSeconds(0);
      interval = window.setInterval(() => {
        setElapsedSeconds((seconds) => seconds + 1);
      }, 1000);
    }

    return () => {
      if (interval) {
        window.clearInterval(interval);
      }
    };
  }, [isLoading]);

  useEffect(() => {
    return () => {
      if (selectedImage?.previewUrl) {
        URL.revokeObjectURL(selectedImage.previewUrl);
      }
    };
  }, [selectedImage?.previewUrl]);

  const handleImageSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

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
    if (selectedImage?.previewUrl) {
      URL.revokeObjectURL(selectedImage.previewUrl);
    }
    setSelectedImage(null);
    setImageError(null);
    if (imageInputRef.current) {
      imageInputRef.current.value = "";
    }
  };

  const handlePost = async () => {
    // Wait for the wallet session before posting.
    if (isAuthLoading) {
      // Optionally, show a loading indicator or disable the post button
      // For now, just prevent posting while auth state is loading
      return;
    }
    if (!user) {
      toast({
        variant: "destructive",
        title: "Authentication Required",
        description: "Please sign in before posting.",
        duration: 3000,
      });
      return;
    }
    if (!isWalletReady) {
      toast({ description: "Unlock basket to post", duration: 2000 });
      return;
    }

    const finalContent = content.trim();
    const imagePayload = selectedImage
      ? {
          dataBase64: selectedImage.dataBase64,
          mediaType: selectedImage.mediaType,
          size: selectedImage.size,
        }
      : undefined;

    if (!finalContent && !imagePayload) {
      toast({
        variant: "destructive",
        description: "Add text or an image before posting.",
      });
      return;
    }

    setIsLoading(true);
    setPostStage('signing');

    try {
      // Generate AIP signature via builtin WIF or BRC-100 wallet
      const aipData = await signContentWithActiveWallet(
        finalContent,
        undefined,
        imagePayload,
        'post'
      );
      const aipSignature = aipData?.signature;
      const aipSignatures = aipData?.signatures;
      const signerAddress = aipData?.address;
      if (aipData) {
        console.log('Generated AIP signature for owner address:', signerAddress);
      }

      if (!aipSignature || !aipSignatures?.length || !signerAddress) {
        toast({
          variant: "destructive",
          description: "Could not sign with your wallet. Unlock or connect your wallet and try again.",
        });
        setIsLoading(false);
        setPostStage('idle');
        return;
      }

      setPostStage('broadcasting');

      // Call server-side API to fund, broadcast, and index the transaction
      const response = await fetch('/api/sign-and-pay', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          content: finalContent,
          type: 'post',
          image: imagePayload,
          aipSignature,
          aipSignatures,
          signerAddress
        })
      });

      if (!response.ok) {
        const error = await response.json();
        console.error('Sign and pay error:', error);
        throw new Error(error.error || 'Failed to create post');
      }

      const { txid } = await response.json();
      console.log('Transaction broadcasted successfully via API:', txid);
      setPostStage('publishing');

      // *** Optimistic Update: Add post to feed cache immediately ***
      try {
        const now = new Date().toISOString()
        const profileData: Profile = {
          user_id: user.id,
          username: profileUsername || user.bapId || null,
          avatar_url: profileAvatarUrl,
          cover_url: null,
          bap_id: user.bapId,
          created_at: now,
          updated_at: now,
        }
        const newPost = createOptimisticPost({
          txid,
          content: finalContent,
          userId: user.id,
          profile: profileData,
          hasImage: Boolean(imagePayload),
          app: process.env.NEXT_PUBLIC_APP_NAME || 'VZN.gold',
        });

        queryClient.setQueryData<InfiniteData<MainFeedPage, number>>(
          feedQueryKeys.new(),
          (oldData) => prependPostToInfiniteData(oldData, newPost)
        );

        console.log('Optimistically added new post to feed cache:', txid);
      } catch (cacheError) {
        console.warn('Failed to optimistically update cache (post still created):', cacheError);
      }
      // *** End Optimistic Update ***

      setPostStage('done');
      toast({ description: "Post created successfully!", duration: 1500 });
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      resetState();
      onClose();
    } catch (error) {
      console.error("Error creating post:", error);
      toast({
        variant: "destructive",
        description:
          error instanceof Error ? error.message : "Failed to create post",
      });
      setIsLoading(false);
      setPostStage('idle');
    }
  };

  // Handle closing the modal
  const handleDialogOpenChange = (open: boolean) => {
    if (!open && !isLoading) {
      resetState();
      onClose();
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        liquidGlass
        closeDisabled={isLoading}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (isLoading) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (isLoading) event.preventDefault();
        }}
        className="gap-0 w-[calc(100%-1.5rem)] max-w-xl p-0"
      >
        <div className="relative max-h-[88dvh] overflow-y-auto p-5 sm:p-6">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-44 w-56 -translate-x-1/2 rounded-full bg-amber-400/15 blur-3xl"
        />

        <DialogHeader className="relative text-left pr-8">
          <DialogTitle className="font-nordwand text-xl font-bold tracking-tight sm:text-2xl">
            New Post
          </DialogTitle>
          <DialogDescription className="sr-only">
            Create a new post. Add text, markdown, links, or an image.
          </DialogDescription>
        </DialogHeader>

        <div className="relative mt-4 space-y-4">
          {/* Content Input */}
          <div className="animate-in fade-in duration-300 ease-out">
          {isPreview ? (
            <div
              className="vzn-liquid-glass-inset prose prose-sm dark:prose-invert max-w-none min-h-[160px] max-h-[55dvh] overflow-y-auto rounded-2xl p-3.5 transition-colors hover:border-amber-500/45"
              onClick={() => setIsPreview(false)}
            >
              <ReactMarkdown
                remarkPlugins={[remarkMath]}
                rehypePlugins={[rehypeKatex]}
                components={{
                  a: ({ node, href, children, ...props }) => {
                    if (
                      href &&
                      (TWITTER_PATTERN.test(href) ||
                        YOUTUBE_PATTERN.test(href) ||
                        DEXSCREENER_PATTERN.test(href))
                    ) {
                      return (
                        <a
                          {...props}
                          href={href}
                          className="text-amber-600 hover:underline dark:text-amber-300"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {children}
                        </a>
                      );
                    }

                    if (
                      href &&
                      !href.startsWith("/") &&
                      !href.startsWith("#")
                    ) {
                      return <LinkCard href={href}>{children}</LinkCard>;
                    }

                    return (
                      <a
                        {...props}
                        href={href}
                        className="text-amber-600 hover:underline dark:text-amber-300"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {previewContent}
              </ReactMarkdown>

              {/* Twitter embed handling - Extract from both formats */}
              {(() => {
                const match = content.match(
                  /(?:twitter|x)\.com\/[^/]+\/status\/(\d+)/
                );
                const tweetId = match?.[1];

                // If no valid ID found, don't render
                if (!tweetId) return null;

                // Render the tweet with the ID
                return (
                  <div className={`${tweetEmbedClassName} mt-4`}>
                    <SafeTweet id={tweetId} components={tweetComponents} />
                  </div>
                );
              })()}

              {/* YouTube embed */}
              {Array.from(content.matchAll(YOUTUBE_PATTERN))[0] && (
                <YouTubeEmbed
                  url={
                    Array.from(content.matchAll(YOUTUBE_PATTERN))[0][0].split(
                      "&"
                    )[0]
                  }
                />
              )}

              {/* DexScreener embed */}
              {Array.from(content.matchAll(DEXSCREENER_PATTERN))[0] && (
                <DexScreenerEmbed
                  url={Array.from(content.matchAll(DEXSCREENER_PATTERN))[0][0]}
                />
              )}

              {/* Generic link embeds */}
              {previewLinkUrls.length > 0 && (
                <div className="mt-2 space-y-2">
                  {previewLinkUrls.map((url) => (
                    <LinkCard key={url} href={url}>
                      {url}
                    </LinkCard>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="relative">
              <Textarea
                placeholder={selectedImage ? "Add a caption…" : "What's happening?"}
                value={content}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  setContent(nextValue);
                  if (containsTwitterStatusUrl(nextValue)) {
                    setIsPreview(true);
                  }
                }}
                onPaste={(e) => {
                  const pastedText = e.clipboardData.getData('text');
                  if (containsTwitterStatusUrl(pastedText)) {
                    window.setTimeout(() => {
                      setIsPreview(true);
                    }, 0);
                  }
                }}
                className="vzn-liquid-glass-input min-h-[150px] sm:min-h-[170px] resize-none relative z-10 font-nordwand font-normal text-base
                  rounded-2xl px-3.5 py-3 text-foreground placeholder:text-muted-foreground/80
                  focus-visible:ring-2 focus-visible:ring-amber-400/30
                  focus-visible:outline-none focus-visible:ring-offset-0
                  transition-all duration-200"
                style={{
                  WebkitAppearance: "none",
                  WebkitTapHighlightColor: "transparent",
                  fontSize: "16px"
                }}
                maxLength={2000}
                disabled={isLoading}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
              />
            </div>
          )}
          </div>

          <div className="space-y-2">
            <input
              ref={imageInputRef}
              type="file"
              accept={POST_IMAGE_INPUT_ACCEPT}
              className="hidden"
              onChange={handleImageSelect}
              disabled={isLoading || isImageProcessing}
            />

            {selectedImage && (
              <div className="vzn-liquid-glass-inset relative overflow-hidden rounded-2xl">
                <div className="relative flex max-h-60 items-center justify-center bg-foreground/[0.03] dark:bg-black/20 p-2">
                  <Image
                    src={selectedImage.previewUrl}
                    alt="Selected post attachment"
                    width={selectedImage.width}
                    height={selectedImage.height}
                    className="block h-auto max-h-56 w-auto max-w-full rounded-xl ring-1 ring-black/10 drop-shadow-[0_2px_10px_rgba(0,0,0,0.18)]"
                    unoptimized
                  />
                </div>
                <span className="absolute right-2.5 top-2.5">
                  <button
                    type="button"
                    onClick={handleRemoveImage}
                    className="vzn-liquid-glass-btn inline-flex h-7 w-7 items-center justify-center rounded-full text-foreground/80 hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 disabled:pointer-events-none disabled:opacity-50"
                    aria-label="Remove selected image"
                    disabled={isLoading}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </span>
                <div className="border-t border-foreground/[0.08] dark:border-white/[0.09] px-3 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {selectedImage.mediaType.replace("image/", "")} · {formatImageSize(selectedImage.size)} / 1 MB
                </div>
              </div>
            )}

            {imageError && (
              <p className="text-sm text-destructive">{imageError}</p>
            )}
          </div>

          <div className="space-y-3.5 border-t border-foreground/[0.08] pt-3.5 dark:border-white/[0.09]">
            {isLoading && postStage !== 'idle' && (() => {
              const stageMeta = POST_STAGE_META[postStage];
              return (
                <div
                  role="status"
                  aria-live="polite"
                  className="vzn-liquid-glass-inset space-y-2.5 rounded-2xl px-3.5 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      {postStage === 'done' ? (
                        <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-600 dark:text-amber-300" />
                      )}
                      <span className="truncate text-xs font-medium text-foreground">
                        {stageMeta.status}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                      {elapsedSeconds}s
                    </span>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full border border-white/40 bg-foreground/[0.08] dark:border-white/10 dark:bg-black/35">
                    <div
                      className={cn(
                        "h-full rounded-full transition-[width] duration-300 ease-out",
                        postStage === 'done'
                          ? "bg-gradient-to-r from-emerald-400 to-emerald-500 shadow-[0_0_12px_-2px_rgba(16,185,129,0.7)]"
                          : "bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)]"
                      )}
                      style={{ width: `${stageMeta.progress}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {POST_STAGE_STEPS.map((step, index) => {
                      const isComplete = stageMeta.stepIndex > index;
                      const isCurrent = stageMeta.stepIndex === index;
                      return (
                        <div
                          key={step.id}
                          className={cn(
                            "flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] transition-colors",
                            isComplete
                              ? "text-emerald-600 dark:text-emerald-400"
                              : isCurrent
                                ? "text-amber-700 dark:text-amber-300"
                                : "text-muted-foreground/60"
                          )}
                        >
                          {isComplete ? (
                            <Check className="h-3 w-3 shrink-0" />
                          ) : isCurrent ? (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500 animate-pulse" />
                          ) : (
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-40" />
                          )}
                          <span>{step.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsPreview(!isPreview)}
                  className="rounded-full font-mono text-[10px] uppercase tracking-[0.14em] text-foreground/75 hover:bg-white/60 hover:text-amber-700 dark:text-muted-foreground dark:hover:bg-white/[0.08] dark:hover:text-amber-300"
                  disabled={isLoading || !content.trim()}
                >
                  {isPreview ? "Edit" : "Preview"}
                </Button>
                <span className="font-mono tabular-nums text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                  {content.length}/2000
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => imageInputRef.current?.click()}
                  className="h-9 w-9 shrink-0 rounded-full text-foreground/75 hover:bg-white/60 hover:text-amber-700 dark:text-muted-foreground dark:hover:bg-white/[0.08] dark:hover:text-amber-300"
                  disabled={isLoading || isImageProcessing}
                  aria-label="Add image"
                  title="Add image"
                >
                  {isImageProcessing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <ImagePlus className="h-4 w-4" />
                  )}
                </Button>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handlePost}
                  disabled={isLoading || isImageProcessing || !isWalletReady || (!content.trim() && !selectedImage)}
                  className={cn(
                    "vzn-liquid-glass-btn vzn-liquid-glass-btn-active group inline-flex min-w-[116px] items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold text-amber-800 hover:text-amber-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 dark:text-amber-300 dark:hover:text-amber-200 sm:min-w-[152px] sm:px-6",
                    "disabled:pointer-events-none disabled:opacity-55"
                  )}
                >
                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-r from-amber-400/0 via-amber-400/10 to-amber-400/0 opacity-0 transition-opacity group-hover:opacity-100" />
                  <span className="relative flex items-center justify-center gap-2">
                    {isLoading && postStage !== 'idle' ? (
                      <>
                        {postStage === 'done' ? (
                          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        )}
                        <span>{POST_STAGE_META[postStage].buttonLabel}</span>
                      </>
                    ) : (
                      <span>Post</span>
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
