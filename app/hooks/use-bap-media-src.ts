'use client'

import { useEffect, useState } from 'react'

import {
  bapMediaFallbackUrl,
  resolveBapMediaUrl,
} from '@/app/lib/brc100/bap-profile'

/**
 * Prefer the canonical 1Sat CDN URL; on load failure switch to `/api/media`
 * (raw-tx extract) for unconfirmed inscriptions.
 */
export function useBapMediaSrc(
  value: string | null | undefined
): string | null {
  const primary = resolveBapMediaUrl(value)
  const fallback = bapMediaFallbackUrl(value) ?? bapMediaFallbackUrl(primary)
  const [src, setSrc] = useState<string | null>(primary)

  useEffect(() => {
    setSrc(primary)
    if (!primary || !fallback || primary === fallback) return

    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (!cancelled) setSrc(primary)
    }
    img.onerror = () => {
      if (!cancelled) setSrc(fallback)
    }
    img.src = primary

    return () => {
      cancelled = true
      img.onload = null
      img.onerror = null
    }
  }, [primary, fallback])

  return src
}
