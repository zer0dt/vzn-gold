'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, Loader2, Trash2, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Textarea } from '@/app/components/ui/textarea'
import { Avatar, AvatarFallback, AvatarImage } from '@/app/components/ui/avatar'
import { useToast } from '@/app/hooks/use-toast'
import { useBapMediaSrc } from '@/app/hooks/use-bap-media-src'
import {
  POST_IMAGE_INPUT_ACCEPT,
  preparePostImage,
  type PreparedPostImage,
} from '@/app/lib/post-image-utils'
import {
  updateOwnBapProfile,
  type UpdateBapProfileResult,
} from '@/app/lib/brc100/update-bap-profile'
import { isBapIdLikeUsername } from '@/app/lib/display-username'
import type { Profile } from '@/types'

interface EditProfileDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  profile: Profile
  onUpdated: (result: UpdateBapProfileResult) => void
}

function formatProfileUpdateError(
  err: unknown,
  step?: string | null
): {
  title: string
  description: string
  cancelled: boolean
} {
  let raw = err instanceof Error ? err.message : String(err ?? '')
  let walletCall: string | null = null
  let errorCode: string | null = null
  const trimmed = raw.trim()

  // BRC-100 wallet substrates often serialize `{ call, args, code, message }` into Error.message.
  const jsonStart = trimmed.indexOf('{')
  const jsonEnd = trimmed.lastIndexOf('}')
  if (jsonStart !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as {
        call?: unknown
        code?: unknown
        message?: unknown
        error?: unknown
        description?: unknown
      }
      if (typeof parsed.call === 'string' && parsed.call.trim()) {
        walletCall = parsed.call.trim()
      }
      if (
        (typeof parsed.code === 'string' || typeof parsed.code === 'number') &&
        String(parsed.code).trim()
      ) {
        errorCode = String(parsed.code).trim()
      }
      const extracted = [parsed.message, parsed.error, parsed.description].find(
        (v): v is string => typeof v === 'string' && v.trim().length > 0
      )
      if (extracted) {
        raw = extracted.trim()
      }
    } catch {
      // Fall through to plain message handling.
    }
  }

  const lower = raw.toLowerCase()
  if (
    lower.includes('permission denied') ||
    lower.includes('rejected') ||
    lower.includes('declined') ||
    lower.includes('cancel')
  ) {
    return {
      title: 'Update cancelled',
      description: 'Transaction was declined in your wallet.',
      cancelled: true,
    }
  }

  const cleanStep = step?.replace(/…+$/, '').trim()
  const prefixParts = [
    cleanStep ? `${cleanStep}` : null,
    walletCall ? `(${walletCall}${errorCode ? ` #${errorCode}` : ''})` : errorCode ? `(code ${errorCode})` : null,
  ].filter(Boolean)

  const detail = raw || 'Unknown error while publishing BAP profile update.'
  const combined = prefixParts.length
    ? `${prefixParts.join(' ')}: ${detail}`
    : detail

  return {
    title: 'Profile update failed',
    description:
      combined.length > 400 ? `${combined.slice(0, 397)}…` : combined,
    cancelled: false,
  }
}

export function EditProfileDialog({
  open,
  onOpenChange,
  profile,
  onUpdated,
}: EditProfileDialogProps) {
  const { toast } = useToast()

  const initialName =
    profile.username && !isBapIdLikeUsername(profile.username, profile.bap_id)
      ? profile.username
      : ''

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(profile.description ?? '')
  const [avatarUpload, setAvatarUpload] = useState<PreparedPostImage | null>(null)
  const [coverUpload, setCoverUpload] = useState<PreparedPostImage | null>(null)
  const [clearAvatar, setClearAvatar] = useState(false)
  const [clearCover, setClearCover] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const avatarInputRef = useRef<HTMLInputElement>(null)
  const coverInputRef = useRef<HTMLInputElement>(null)

  const existingAvatarUrl = useBapMediaSrc(profile.avatar_url)
  const existingCoverUrl = useBapMediaSrc(profile.cover_url)

  // Reset form state whenever the dialog opens
  useEffect(() => {
    if (!open) return
    setName(
      profile.username && !isBapIdLikeUsername(profile.username, profile.bap_id)
        ? profile.username
        : ''
    )
    setDescription(profile.description ?? '')
    setAvatarUpload((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
    setCoverUpload((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
      return null
    })
    setClearAvatar(false)
    setClearCover(false)
    setStatusMessage(null)
    setErrorMessage(null)
  }, [open, profile.username, profile.bap_id, profile.description])

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (avatarUpload?.previewUrl) URL.revokeObjectURL(avatarUpload.previewUrl)
    }
  }, [avatarUpload])

  useEffect(() => {
    return () => {
      if (coverUpload?.previewUrl) URL.revokeObjectURL(coverUpload.previewUrl)
    }
  }, [coverUpload])

  const previewAvatarUrl = clearAvatar
    ? null
    : avatarUpload?.previewUrl ?? existingAvatarUrl
  const previewCoverUrl = clearCover
    ? null
    : coverUpload?.previewUrl ?? existingCoverUrl

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
    kind: 'avatar' | 'cover'
  ) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setErrorMessage(null)
    try {
      const prepared = await preparePostImage(file)
      if (kind === 'avatar') {
        setAvatarUpload((prev) => {
          if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
          return prepared
        })
        setClearAvatar(false)
      } else {
        setCoverUpload((prev) => {
          if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl)
          return prepared
        })
        setClearCover(false)
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Could not process selected image.'
      )
    }
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (isSaving) return

    let currentStep = 'Preparing update…'
    setIsSaving(true)
    setErrorMessage(null)
    setStatusMessage(currentStep)

    try {
      const result = await updateOwnBapProfile({
        name: name.trim(),
        description: description.trim(),
        image: clearAvatar ? null : undefined,
        header: clearCover ? null : undefined,
        avatarUpload: avatarUpload
          ? {
            dataBase64: avatarUpload.dataBase64,
            mediaType: avatarUpload.mediaType,
          }
          : null,
        coverUpload: coverUpload
          ? {
            dataBase64: coverUpload.dataBase64,
            mediaType: coverUpload.mediaType,
          }
          : null,
        onStatus: (step) => {
          currentStep = step
          setStatusMessage(step)
        },
      })

      onUpdated(result)
      toast({
        title: 'BAP profile updated',
        description: `Published on-chain (${result.txid.slice(0, 10)}…).`,
      })
      onOpenChange(false)
    } catch (err) {
      console.error('[bap] profile update failed:', err)
      const formatted = formatProfileUpdateError(err, currentStep)
      toast({
        variant: formatted.cancelled ? 'default' : 'destructive',
        title: formatted.title,
        description: formatted.description,
        duration: formatted.cancelled ? 3000 : 6000,
      })
    } finally {
      setIsSaving(false)
      setStatusMessage(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !isSaving && onOpenChange(next)}>
      <DialogContent
        liquidGlass
        closeDisabled={isSaving}
        onInteractOutside={(event) => {
          if (isSaving) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (isSaving) event.preventDefault()
        }}
        className="gap-0 w-[calc(100%-1.5rem)] max-w-lg p-0"
      >
        <div className="relative max-h-[88dvh] overflow-y-auto p-5 sm:p-6">
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 left-1/2 h-44 w-56 -translate-x-1/2 rounded-full bg-amber-400/15 blur-3xl"
          />

          <DialogHeader className="relative pr-8 text-left">
            <DialogTitle className="font-nordwand text-xl font-bold tracking-tight sm:text-2xl">
              Edit BAP Profile
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm text-muted-foreground">
              Publishes a signed BAP ALIAS update on-chain.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="relative mt-5 space-y-5">
            {/* Cover + Avatar preview picker (mirrors real profile page overlap) */}
            <div>
              <div className="vzn-liquid-glass-inset relative h-40 sm:h-44 w-full overflow-hidden rounded-2xl">
                <div
                  className="h-full w-full"
                  style={
                    previewCoverUrl
                      ? {
                        backgroundImage: `url(${previewCoverUrl})`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }
                      : {
                        background:
                          'linear-gradient(135deg, rgba(245,158,11,0.18) 0%, rgba(245,158,11,0.06) 50%, rgba(245,158,11,0.02) 100%)',
                      }
                  }
                />
                <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSaving}
                    onClick={() => coverInputRef.current?.click()}
                    className="vzn-liquid-glass-btn h-8 gap-1.5 rounded-full px-3 text-xs font-semibold text-foreground hover:text-foreground"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    Cover
                  </Button>
                  {previewCoverUrl ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="outline"
                      disabled={isSaving}
                      aria-label="Remove cover image"
                      onClick={() => {
                        setCoverUpload(null)
                        setClearCover(true)
                      }}
                      className="vzn-liquid-glass-btn h-8 w-8 rounded-full text-foreground hover:text-foreground"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept={POST_IMAGE_INPUT_ACCEPT}
                  className="hidden"
                  onChange={(e) => void handleFileChange(e, 'cover')}
                />
              </div>

              <div className="relative z-10 -mt-12 sm:-mt-14 flex items-end gap-3 px-4">
                <div className="relative">
                  <Avatar className="h-24 w-24 sm:h-28 sm:w-28 ring-4 ring-white/85 dark:ring-black/65 bg-muted shadow-[0_12px_32px_-12px_rgba(245,158,11,0.35)]">
                    {previewAvatarUrl ? (
                      <AvatarImage src={previewAvatarUrl} alt="Avatar preview" />
                    ) : (
                      <AvatarImage src="/default-avy.png" alt="Default Avatar" />
                    )}
                    <AvatarFallback />
                  </Avatar>
                  {previewAvatarUrl ? (
                    <span className="absolute right-0.5 top-0.5">
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => {
                          setAvatarUpload(null)
                          setClearAvatar(true)
                        }}
                        aria-label="Remove avatar"
                        title="Remove avatar"
                        className="vzn-liquid-glass-btn flex h-7 w-7 items-center justify-center rounded-full text-foreground disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  ) : null}
                  <span className="absolute bottom-0.5 right-0.5">
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => avatarInputRef.current?.click()}
                      aria-label="Change avatar image"
                      title="Change avatar"
                      className="vzn-liquid-glass-btn flex h-7 w-7 items-center justify-center rounded-full text-foreground disabled:opacity-50"
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>
                  </span>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept={POST_IMAGE_INPUT_ACCEPT}
                    className="hidden"
                    onChange={(e) => void handleFileChange(e, 'avatar')}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="bap-profile-name"
                className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
              >
                Display Name
              </Label>
              <Input
                id="bap-profile-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                maxLength={64}
                disabled={isSaving}
                className="vzn-liquid-glass-input h-11 rounded-2xl px-3.5 text-foreground placeholder:text-muted-foreground/80 focus-visible:ring-2 focus-visible:ring-amber-400/30 focus-visible:ring-offset-0"
              />
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="bap-profile-description"
                className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
              >
                Bio
              </Label>
              <Textarea
                id="bap-profile-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Tell people a bit about yourself"
                rows={3}
                maxLength={280}
                disabled={isSaving}
                className="vzn-liquid-glass-input resize-none rounded-2xl px-3.5 py-2.5 text-foreground placeholder:text-muted-foreground/80 focus-visible:ring-2 focus-visible:ring-amber-400/30 focus-visible:ring-offset-0"
              />
            </div>

            {errorMessage ? (
              <p className="rounded-2xl border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                {errorMessage}
              </p>
            ) : null}

            <DialogFooter className="gap-2 border-t border-foreground/10 pt-4 dark:border-white/10 sm:gap-2.5">
              <Button
                type="button"
                variant="outline"
                disabled={isSaving}
                onClick={() => onOpenChange(false)}
                className="vzn-liquid-glass-btn rounded-full px-5 font-sans font-semibold text-foreground hover:text-foreground"
              >
                Cancel
              </Button>
                <Button
                type="submit"
                variant="outline"
                disabled={isSaving}
                className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active rounded-full px-6 font-sans font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    {statusMessage || 'Publishing…'}
                  </>
                ) : (
                  'Save on-chain'
                )}
            </Button>
          </DialogFooter>
        </form>
      </div>
    </DialogContent>
    </Dialog >
  )
}
