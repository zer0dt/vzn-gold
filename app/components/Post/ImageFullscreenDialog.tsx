import type React from 'react';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { X } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from "@/app/components/ui/dialog";
import { detectPostMediaKind, type PostMediaKind } from '@/app/lib/post-image-utils';

type ImageFullscreenDialogProps = {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  imageUrl: string | null; // Pass the determined media URL
  imageClassName?: string;
};

/**
 * A dialog component to display an image (or video) in fullscreen mode.
 */
export const ImageFullscreenDialog = ({ isOpen, onOpenChange, imageUrl, imageClassName }: ImageFullscreenDialogProps) => {
  const [mediaKind, setMediaKind] = useState<PostMediaKind>('image');

  useEffect(() => {
    if (!imageUrl || !isOpen) return;

    let cancelled = false;
    detectPostMediaKind(imageUrl).then((kind) => {
      if (!cancelled) setMediaKind(kind);
    });

    return () => {
      cancelled = true;
    };
  }, [imageUrl, isOpen]);

  if (!imageUrl) return null;

  const handleClose = () => onOpenChange(false);
  const stopPropagation = (e: React.MouseEvent) => e.stopPropagation();

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="max-w-[100vw] max-h-[100vh] w-screen h-screen p-0 border-0 bg-black/90 flex items-center justify-center z-[110]"
        onClick={handleClose}
      >
        <DialogTitle className="sr-only">Post attachment</DialogTitle>
        <span className="absolute right-4 top-4 z-[111]">
          <button
            type="button"
            aria-label="Close fullscreen media view"
            className="vzn-liquid-glass-btn inline-flex h-9 w-9 items-center justify-center rounded-full text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
            onClick={handleClose}
          >
            <X className="h-4 w-4" />
          </button>
        </span>

        <div className="relative w-full h-full flex items-center justify-center p-4">
          {mediaKind === 'video' ? (
            <video
              key={imageUrl}
              src={imageUrl}
              controls
              autoPlay
              playsInline
              className="w-auto h-auto max-w-[95vw] max-h-[95vh] object-contain"
              onClick={stopPropagation}
            />
          ) : (
            <Image
              key={imageUrl}
              src={imageUrl}
              alt="Full screen post attachment"
              width={1920}
              height={1080}
              className={imageClassName ?? "w-auto h-auto max-w-[95vw] max-h-[95vh] object-contain select-none"}
              unoptimized
              priority
              onClick={stopPropagation}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};
