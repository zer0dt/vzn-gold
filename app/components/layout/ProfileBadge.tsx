"use client"

import Image from "next/image"
import {
  isBapIdLikeUsername,
  shortenIdentifier,
} from "@/app/lib/display-username"
import { useBapMediaSrc } from "@/app/hooks/use-bap-media-src"
import { formatSatsAbbreviated } from "@/app/lib/utils"

type ProfileBadgeProps = {
  isAuthLoading: boolean
  isFetchingProfile: boolean
  profileUsername: string | null
  profileAvatarUrl: string | null
  fallbackUsername: string
  lockedSats?: number | null
  isLoadingLockedSats?: boolean
  isActive?: boolean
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
): {
  label: string
  fullLabel: string
  isIdentifierFallback: boolean
  isDefaultBapId: boolean
} {
  const candidate = (profileUsername || fallbackUsername || "User").trim()
  if (!candidate) {
    return {
      label: "User",
      fullLabel: "User",
      isIdentifierFallback: false,
      isDefaultBapId: false,
    }
  }

  if (isBapIdLikeUsername(candidate)) {
    return {
      label: shortenIdentifier(candidate, 5, 4),
      fullLabel: candidate,
      isIdentifierFallback: true,
      isDefaultBapId: true,
    }
  }

  if (isAddressLikeLabel(candidate)) {
    const label =
      candidate.length > 16 || !/[.…]/.test(candidate)
        ? shortenIdentifier(candidate, 5, 4)
        : candidate.replace(/\.{2,}/g, "…").replace(/…+/g, "…")
    return {
      label,
      fullLabel: candidate,
      isIdentifierFallback: true,
      isDefaultBapId: false,
    }
  }

  return {
    label: candidate,
    fullLabel: candidate,
    isIdentifierFallback: false,
    isDefaultBapId: false,
  }
}

export default function ProfileBadge({
  isAuthLoading,
  isFetchingProfile,
  profileUsername,
  profileAvatarUrl,
  fallbackUsername,
  lockedSats = null,
  isLoadingLockedSats = false,
  isActive = false,
  onNavigateProfile,
}: ProfileBadgeProps) {
  const avatarSrc = useBapMediaSrc(profileAvatarUrl)

  if (isAuthLoading) return null

  const { label, fullLabel, isIdentifierFallback, isDefaultBapId } =
    resolveBadgeLabel(profileUsername, fallbackUsername)
  const hasLockedSats = typeof lockedSats === "number"
  const buttonTitle = hasLockedSats
    ? `${fullLabel} · ${lockedSats.toLocaleString()} sats locked`
    : fullLabel

  return (
    <div className="px-0.5 pt-0.5 pb-1 mb-2">
      <div className="flex justify-center">
        {isFetchingProfile ? (
          <div className="vzn-liquid-glass-btn inline-flex items-center gap-3 rounded-full pl-2.5 pr-5 py-2 animate-pulse">
            <div className="w-11 h-11 rounded-full bg-muted shrink-0" />
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <div className="w-24 h-4 rounded bg-muted" />
                <div className="w-4 h-4 rounded-full bg-muted" />
              </div>
              <div className="w-20 h-3 rounded bg-muted/80" />
            </div>
          </div>
        ) : (
          <button
            type="button"
            className={`vzn-liquid-glass-btn inline-flex items-center gap-3 max-w-full rounded-full pl-2.5 pr-5 py-2 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 ${
              isActive ? 'vzn-liquid-glass-btn-active' : ''
            }`}
            onClick={onNavigateProfile}
            title={buttonTitle}
          >
            <div className="relative w-11 h-11 flex-shrink-0 rounded-full overflow-hidden ring-1 ring-border bg-muted">
              {avatarSrc ? (
                <Image
                  src={avatarSrc}
                  alt={label}
                  fill
                  sizes="44px"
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
                  sizes="44px"
                  className="object-cover"
                  loading="lazy"
                  fetchPriority="low"
                />
              )}
            </div>
            <div className="flex flex-col items-start min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 max-w-full">
                <span
                  className={
                    isIdentifierFallback
                      ? "font-mono text-[13px] font-semibold tracking-tight whitespace-nowrap"
                      : "font-nordwand text-[17px] font-bold tracking-tight truncate"
                  }
                >
                  {label}
                </span>
                {!isDefaultBapId && (
                  <Image
                    src="/icons/orange-verified.svg"
                    alt="Verified"
                    title="Verified"
                    width={17}
                    height={17}
                    className="inline-block align-middle flex-shrink-0"
                    loading="lazy"
                    fetchPriority="low"
                  />
                )}
              </div>
              {isLoadingLockedSats ? (
                <span
                  aria-hidden="true"
                  className="mt-1 h-3 w-20 rounded-full bg-amber-500/15 dark:bg-amber-400/15 animate-pulse"
                />
              ) : hasLockedSats ? (
                <span className="mt-0.5 inline-flex items-baseline gap-1 text-xs leading-none">
                  <span className="font-mono font-semibold tabular-nums tracking-tight text-amber-800/90 dark:text-amber-300/90">
                    {formatSatsAbbreviated(lockedSats)}
                  </span>
                  <span className="font-sans text-[11px] font-medium text-muted-foreground/85">
                    sats locked
                  </span>
                </span>
              ) : null}
            </div>
          </button>
        )}
      </div>
    </div>
  )
}
