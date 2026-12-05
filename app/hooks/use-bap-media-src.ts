'use client'

import { useEffect, useState } from 'react'

import {
  bapMediaFallbackUrl,
  resolveBapMediaUrl,
} from '@/app/lib/brc100/bap-profile'

export type BapMediaStatus = 'idle' | 'loading' | 'loaded' | 'error'

export interface BapMediaState {
  src: string | null
  status: BapMediaStatus
  isLoading: boolean
}

/**
 * Resolve a BAP media URL with 1Sat CDN -> `/api/media` fallback and track
 * its image load status so callers can show a loading indicator while the
 * primary or fallback asset is still fetching.
 */
export function useBapMedia(
  value: string | null | undefined
): BapMediaState {
  const primary = resolveBapMediaUrl(value)
  const fallback = bapMediaFallbackUrl(value) ?? bapMediaFallbackUrl(primary)

  const [state, setState] = useState<{
    key: string | null
    src: string | null
    status: BapMediaStatus
  }>(() => ({
    key: primary,
    src: primary,
    status: primary ? 'loading' : 'idle',
  }))

  useEffect(() => {
    if (!primary) {
      setState({ key: null, src: null, status: 'idle' })
      return
    }

    let cancelled = false
    let activeImg: HTMLImageElement | null = null

    const startLoad = (
      url: string,
      onSuccess: () => void,
      onFailure: () => void
    ) => {
      const img = new Image()
      activeImg = img
      img.onload = () => {
        if (!cancelled) onSuccess()
      }
      img.onerror = () => {
        if (!cancelled) onFailure()
      }
      img.src = url
      if (img.complete && img.naturalWidth > 0) {
        img.onload = null
        img.onerror = null
        activeImg = null
        onSuccess()
      }
    }

    setState({ key: primary, src: primary, status: 'loading' })

    startLoad(
      primary,
      () => {
        setState({ key: primary, src: primary, status: 'loaded' })
      },
      () => {
        if (fallback && fallback !== primary) {
          setState({ key: primary, src: fallback, status: 'loading' })
          startLoad(
            fallback,
            () => {
              setState({ key: primary, src: fallback, status: 'loaded' })
            },
            () => {
              setState({ key: primary, src: null, status: 'error' })
            }
          )
        } else {
          setState({ key: primary, src: null, status: 'error' })
        }
      }
    )

    return () => {
      cancelled = true
      if (activeImg) {
        activeImg.onload = null
        activeImg.onerror = null
      }
    }
  }, [primary, fallback])

  if (state.key !== primary) {
    return {
      src: primary,
      status: primary ? 'loading' : 'idle',
      isLoading: Boolean(primary),
    }
  }

  return {
    src: state.src,
    status: state.status,
    isLoading: state.status === 'loading',
  }
}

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
