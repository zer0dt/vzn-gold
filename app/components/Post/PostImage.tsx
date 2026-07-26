import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Image from 'next/image';
import { Loader2, RefreshCw } from 'lucide-react';
import {
  resolvePostMedia,
  type PostMediaKind,
} from '@/app/lib/post-image-utils';
import type { PostProps } from './postTypes';

type PostImageProps = {
  post: PostProps['post'];
  onImageClick: () => void; // Callback to open fullscreen dialog
};

type LoadStatus = 'loading' | 'loaded' | 'processing';

// Backoff schedule (ms) for retrying while GorillaPool indexes the on-chain content.
const RETRY_DELAYS_MS = [3000, 5000, 8000, 13000, 21000, 30000];
const MAX_AUTO_RETRIES = RETRY_DELAYS_MS.length;

/**
 * Displays the image or video attached to a post, if present.
 * Twetch videos use the same ordinals.gorillapool.io/content/{txid}_{vout} path as images;
 * we resolve the outpoint + content-type before choosing <img> vs <video>.
 */
export const PostImage = React.memo(({ post, onImageClick }: PostImageProps) => {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaKind, setMediaKind] = useState<PostMediaKind | null>(null);
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [retryCount, setRetryCount] = useState(0);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const mediaKey = `${post.txid}:${post.hasImage ? 1 : 0}:${post.content ?? ''}`;

  // Cache-busting src so each retry actually re-requests the content.
  const mediaSrc = useMemo(() => {
    if (!mediaUrl) return null;
    return retryCount > 0 ? `${mediaUrl}?retry=${retryCount}` : mediaUrl;
  }, [mediaUrl, retryCount]);

  // Resolve outpoint + media kind whenever the attachment identity changes.
  useEffect(() => {
    setStatus('loading');
    setRetryCount(0);
    setMediaUrl(null);
    setMediaKind(null);

    if (!post.hasImage) return;

    let cancelled = false;
    resolvePostMedia({
      txid: post.txid,
      content: post.content,
      hasImage: post.hasImage,
    }).then((resolved) => {
      if (cancelled || !resolved) return;
      setMediaUrl(resolved.url);
      setMediaKind(resolved.kind);
    });

    return () => {
      cancelled = true;
    };
  }, [mediaKey, post.txid, post.hasImage, post.content]);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const handleMediaLoad = useCallback(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setStatus('loaded');
  }, []);

  // iOS Safari often never fires `loadeddata` with preload=metadata, and a 0×0 video will
  // not decode at all. Mark ready from metadata / canplay, and from readyState if already set.
  const attachVideoRef = useCallback(
    (node: HTMLVideoElement | null) => {
      videoRef.current = node;
      if (!node) return;
      if (node.readyState >= HTMLMediaElement.HAVE_METADATA) {
        handleMediaLoad();
      }
    },
    [handleMediaLoad]
  );

  // Browsers only allow autoplay when muted. Play while mostly in view; pause when not.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || mediaKind !== 'video' || status !== 'loaded') return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) {
          // Start muted for autoplay policy; leave muted alone after so unmute sticks.
          void video.play().catch(() => {
            // Autoplay can still be blocked; controls remain available.
          });
        } else {
          video.pause();
        }
      },
      { threshold: [0, 0.5, 1] }
    );

    observer.observe(video);
    return () => observer.disconnect();
  }, [mediaKind, status, mediaSrc]);

  const handleMediaError = useCallback(() => {
    setStatus('processing');
    setRetryCount((current) => {
      if (current >= MAX_AUTO_RETRIES) {
        return current; // Stop auto-retrying; user can retry manually.
      }
      const delay = RETRY_DELAYS_MS[current] ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        setStatus('loading');
        setRetryCount((c) => c + 1);
      }, delay);
      return current;
    });
  }, []);

  const handleManualRetry = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setStatus('loading');
    setRetryCount((c) => c + 1);
  }, []);

  const handleContainerClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent post navigation
    // Videos keep native controls — only open fullscreen for still images.
    if (status === 'loaded' && mediaKind !== 'video') {
      onImageClick();
    }
  }, [status, mediaKind, onImageClick]);

  // Don't render anything if there's no attachment
  if (!post.hasImage) {
    return null;
  }

  const isLoaded = status === 'loaded';
  const isProcessing = status === 'processing';
  const autoRetriesExhausted = isProcessing && retryCount >= MAX_AUTO_RETRIES;
  const isVideo = mediaKind === 'video';
  const kindReady = Boolean(mediaSrc && mediaKind);

  return (
    <div className="mt-2">
      <div
        className={`relative ${isLoaded && !isVideo ? 'cursor-pointer' : ''}`}
        onClick={handleContainerClick}
      >
        {kindReady && isVideo && (
          <video
            ref={attachVideoRef}
            key={mediaSrc!}
            src={mediaSrc!}
            controls
            muted
            loop
            playsInline
            // iOS needs a real laid-out element to fetch/decode; keep it in flow (not 0×0).
            preload="auto"
            className="mx-auto block h-auto w-auto max-h-[420px] max-w-full rounded-2xl object-contain drop-shadow-[0_2px_10px_rgba(0,0,0,0.18)]"
            onLoadedMetadata={handleMediaLoad}
            onLoadedData={handleMediaLoad}
            onCanPlay={handleMediaLoad}
            onError={handleMediaError}
            onClick={(e) => e.stopPropagation()}
          />
        )}
        {kindReady && !isVideo && (
          <Image
            key={mediaSrc!}
            src={mediaSrc!}
            alt="Post attachment"
            width={1200}
            height={675}
            className={`mx-auto block h-auto w-auto max-h-[420px] max-w-full rounded-2xl object-contain drop-shadow-[0_2px_10px_rgba(0,0,0,0.18)] ${
              isLoaded ? '' : 'pointer-events-none absolute h-0 w-0 opacity-0'
            }`}
            loading="lazy"
            unoptimized
            onLoad={handleMediaLoad}
            onError={handleMediaError}
          />
        )}

        {/* Placeholder while loading or processing on-chain */}
        {!isLoaded && (
          <div
            className={`flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-border/50 bg-muted/40 px-4 text-center ${
              isVideo && kindReady
                ? 'pointer-events-none absolute inset-0 min-h-[160px]'
                : 'min-h-[160px]'
            }`}
          >
            {isProcessing ? (
              <>
                <div className="flex items-center gap-2 text-sm font-medium text-foreground/80">
                  {!autoRetriesExhausted && <Loader2 className="h-4 w-4 animate-spin text-primary/70" />}
                  <span>Processing {isVideo ? 'video' : 'media'} on-chain</span>
                </div>
                <p className="max-w-[260px] text-xs text-muted-foreground">
                  {autoRetriesExhausted
                    ? "This is taking longer than usual. The media will appear once it's indexed."
                    : 'This attachment is being processed onchain. This can take a moment.'}
                </p>
                {autoRetriesExhausted && (
                  <button
                    type="button"
                    onClick={handleManualRetry}
                    className="pointer-events-auto mt-1 inline-flex items-center gap-1.5 rounded-full border border-amber-300/60 bg-amber-500 px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-black transition-colors hover:bg-amber-400"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                )}
              </>
            ) : (
              <Loader2 className="h-6 w-6 animate-spin text-primary/70" />
            )}
          </div>
        )}
      </div>
    </div>
  );
});

PostImage.displayName = 'PostImage';
