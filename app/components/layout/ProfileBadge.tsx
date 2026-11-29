"use client"

import Image from "next/image"
import {
  formatProfileDisplayName,
  isBapIdLikeUsername,
} from "@/app/lib/display-username"
import { useBapMediaSrc } from "@/app/hooks/use-bap-media-src"
import { shortenAddress } from "@/app/lib/overlay/address"

type ProfileBadgeProps = {
  isAuthLoading: boolean
  isFetchingProfile: boolean
  profileUsername: string | null
  profileAvatarUrl: string | null
  fallbackUsername: string
  onNavigateProfile: () => void
}

/** True when the label is (or looks like) a wallet address, not a chosen username. */
function isAddressLikeLabel(value: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) return false
  if (isBapIdLikeUsername(trimmed)) return false
  // Full or truncated P2PKH / CashAddr-style identifiers
  if (/^[13][a-km-zA-HJ-NP-Z1-9]{20,}/.test(trimmed)) return true
  if (/^1[a-zA-Z0-9]{4,}[.…]+[a-zA-Z0-9]{2,}$/.test(trimmed)) return true
  return false
}

function resolveBadgeLabel(
  profileUsername: string | null,
  fallbackUsername: string
): { label: string; fullLabel: string } {
  const candidate = (profileUsername || fallbackUsername || "User").trim()
  if (!candidate) {
    return { label: "User", fullLabel: "User" }
  }

  if (isBapIdLikeUsername(candidate)) {
    return {
      label: formatProfileDisplayName(candidate),
      fullLabel: candidate,
    }
  }

  if (isAddressLikeLabel(candidate)) {
    const label =
      candidate.length > 16 || !/[.…]/.test(candidate)
        ? shortenAddress(candidate)
        : candidate.replace(/\.{2,}/g, "…").replace(/…+/g, "…")
    return { label, fullLabel: candidate }
  }

  return { label: candidate, fullLabel: candidate }
}

export default function ProfileBadge({
  isAuthLoading,
  isFetchingProfile,
  profileUsername,
  profileAvatarUrl,
  fallbackUsername,
  onNavigateProfile,
}: ProfileBadgeProps) {
  if (isAuthLoading) return null

  const { label, fullLabel } = resolveBadgeLabel(profileUsername, fallbackUsername)
  const avatarSrc = useBapMediaSrc(profileAvatarUrl)

  return (
    <div className="px-3 py-2 mb-4">
      <div className="flex justify-center mb-1">
        {isFetchingProfile ? (
          <div className="inline-flex items-center gap-3 rounded-full border border-border/80 dark:border-border/70 bg-card px-3 py-1.5 shadow-sm dark:shadow-none animate-pulse">
            <div className="flex items-center gap-2">
              <div className="w-10 h-10 rounded-full bg-muted" />
              <div className="w-20 h-4 rounded bg-muted" />
              <div className="w-4 h-4 rounded-full bg-muted" />
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="inline-flex items-center gap-2.5 rounded-full border border-border/80 dark:border-border/70 bg-card px-3 py-1.5 shadow-sm dark:shadow-none cursor-pointer transition-colors hover:border-amber-500/60 hover:bg-card/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50"
            onClick={onNavigateProfile}
            title={fullLabel}
          >
            <div className="relative w-10 h-10 flex-shrink-0 rounded-full overflow-hidden ring-1 ring-border bg-muted">
              {avatarSrc ? (
                <Image
                  src={avatarSrc}
                  alt={label}
                  fill
                  sizes="40px"
                  className="object-cover"
                  loading="lazy"
                  fetchPriority="low"
                  unoptimized
                />
              ) : (
                <Image
                  src="/default-avy.png"
                  alt="Default Avatar"
                  fill
                  sizes="40px"
                  className="object-cover"
                  loading="lazy"
                  fetchPriority="low"
                />
              )}
            </div>
            <span className="font-nordwand text-base font-bold tracking-tight whitespace-nowrap">
              {label}
            </span>
            <Image
              src="/icons/orange-verified.svg"
              alt="Verified"
              title="Verified"
              width={16}
              height={16}
              className="inline-block align-middle flex-shrink-0"
              loading="lazy"
              fetchPriority="low"
            />
          </button>
        )}
      </div>
    </div>
  )
}
