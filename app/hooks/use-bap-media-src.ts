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
  /** True when the image resolved synchronously from browser memory cache. */
  wasCached: boolean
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
    wasCached: boolean
  }>(() => ({
    key: primary,
    src: primary,
    status: primary ? 'loading' : 'idle',
    wasCached: false,
  }))

  useEffect(() => {
    if (!primary) {
      setState({ key: null, src: null, status: 'idle', wasCached: false })
      return
    }

    let cancelled = false
    let activeImg: HTMLImageElement | null = null

    const finishDecoded = (
      img: HTMLImageElement,
      onReady: () => void
    ) => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => undefined).then(() => {
          if (!cancelled) onReady()
        })
      } else if (!cancelled) {
        onReady()
      }
    }

    const startLoad = (
      url: string,
      onSuccess: (wasCached: boolean) => void,
      onFailure: () => void
    ) => {
      const img = new Image()
      activeImg = img
      img.onload = () => {
        if (!cancelled) {
          finishDecoded(img, () => onSuccess(false))
        }
      }
      img.onerror = () => {
        if (!cancelled) onFailure()
      }
      img.src = url
      if (img.complete && img.naturalWidth > 0) {
        img.onload = null
        img.onerror = null
        activeImg = null
        onSuccess(true)
        return true
      }
      return false
    }

    const hitCache = startLoad(
      primary,
      (wasCached) => {
        setState({ key: primary, src: primary, status: 'loaded', wasCached })
      },
      () => {
        if (fallback && fallback !== primary) {
          const hitFallbackCache = startLoad(
            fallback,
            (wasCached) => {
              setState({
                key: primary,
                src: fallback,
                status: 'loaded',
                wasCached,
              })
            },
            () => {
              setState({
                key: primary,
                src: null,
                status: 'error',
                wasCached: false,
              })
            }
          )
          if (!hitFallbackCache) {
            setState({
              key: primary,
              src: fallback,
              status: 'loading',
              wasCached: false,
            })
          }
        } else {
          setState({
            key: primary,
            src: null,
            status: 'error',
            wasCached: false,
          })
        }
      }
    )

    if (!hitCache) {
      setState({
        key: primary,
        src: primary,
        status: 'loading',
        wasCached: false,
      })
    }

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
      wasCached: false,
    }
  }

  return {
    src: state.src,
    status: state.status,
    isLoading: state.status === 'loading',
    wasCached: state.wasCached,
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
