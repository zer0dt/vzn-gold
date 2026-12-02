'use client'

import { useEffect, useRef, useState } from 'react'
import { Camera, Loader2, Trash2 } from 'lucide-react'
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
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle className="font-nordwand text-xl">
            Edit BAP Profile
          </DialogTitle>
          <DialogDescription>
            Publishes a signed BAP ALIAS update on-chain using your connected wallet.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Cover + Avatar preview picker */}
          <div className="space-y-2">
            <div className="relative h-36 w-full overflow-hidden rounded-xl border border-border/70 bg-muted">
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
              <div className="absolute right-2 top-2 flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isSaving}
                  onClick={() => coverInputRef.current?.click()}
                  className="h-8 gap-1.5 bg-background/80 backdrop-blur hover:bg-background/95"
                >
                  <Camera className="h-3.5 w-3.5" />
                  Cover
                </Button>
                {previewCoverUrl ? (
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    disabled={isSaving}
                    aria-label="Remove cover image"
                    onClick={() => {
                      setCoverUpload(null)
                      setClearCover(true)
                    }}
                    className="h-8 w-8 bg-background/80 backdrop-blur hover:bg-background/95"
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

            <div className="relative -mt-12 flex items-end gap-3 px-3">
              <div className="relative">
                <Avatar className="h-20 w-20 ring-4 ring-background bg-muted">
                  {previewAvatarUrl ? (
                    <AvatarImage src={previewAvatarUrl} alt="Avatar preview" />
                  ) : (
                    <AvatarImage src="/default-avy.png" alt="Default Avatar" />
                  )}
                  <AvatarFallback />
                </Avatar>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => avatarInputRef.current?.click()}
                  aria-label="Change avatar image"
                  className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full border border-border bg-background/90 text-foreground shadow-sm transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                </button>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept={POST_IMAGE_INPUT_ACCEPT}
                  className="hidden"
                  onChange={(e) => void handleFileChange(e, 'avatar')}
                />
              </div>

              {previewAvatarUrl ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isSaving}
                  onClick={() => {
                    setAvatarUpload(null)
                    setClearAvatar(true)
                  }}
                  className="h-7 px-2 text-xs text-muted-foreground"
                >
                  Remove avatar
                </Button>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="bap-profile-name">Display Name</Label>
            <Input
              id="bap-profile-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              maxLength={64}
              disabled={isSaving}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="bap-profile-description">Bio</Label>
            <Textarea
              id="bap-profile-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Tell people a bit about yourself"
              rows={3}
              maxLength={280}
              disabled={isSaving}
            />
          </div>

          {errorMessage ? (
            <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {errorMessage}
            </p>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="outline"
              disabled={isSaving}
              className="border-amber-500/70 bg-transparent text-amber-600 hover:border-amber-500 hover:bg-amber-500/10 hover:text-amber-600 dark:text-amber-400 dark:hover:text-amber-300"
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
      </DialogContent>
    </Dialog>
  )
}
