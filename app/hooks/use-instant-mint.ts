'use client'

import { useCallback, useEffect, useState } from 'react'

const STORAGE_KEY = 'vzn:instant-lock-mint'
const CHANGE_EVENT = 'vzn-instant-mint-change'

export type InstantMintPreference = {
  enabled: boolean
  consentedSats: number | null
}

const DEFAULT_PREFERENCE: InstantMintPreference = {
  enabled: false,
  consentedSats: null,
}

let activeInstantMintPostTxid: string | null = null

export function getActiveInstantMintPostTxid(): string | null {
  return activeInstantMintPostTxid
}

export function acquireInstantMintSlot(postTxid: string): boolean {
  if (activeInstantMintPostTxid !== null) {
    return false
  }
  activeInstantMintPostTxid = postTxid
  return true
}

export function releaseInstantMintSlot(postTxid: string): void {
  if (activeInstantMintPostTxid === postTxid) {
    activeInstantMintPostTxid = null
  }
}

function readPreference(): InstantMintPreference {
  if (typeof window === 'undefined') {
    return DEFAULT_PREFERENCE
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_PREFERENCE
    const parsed = JSON.parse(raw) as Partial<InstantMintPreference>
    return {
      enabled: parsed.enabled === true,
      consentedSats:
        typeof parsed.consentedSats === 'number' && Number.isFinite(parsed.consentedSats)
          ? parsed.consentedSats
          : null,
    }
  } catch {
    return DEFAULT_PREFERENCE
  }
}

function writePreference(next: InstantMintPreference): void {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage write errors (e.g., private browsing quota)
  }

  window.dispatchEvent(new CustomEvent<InstantMintPreference>(CHANGE_EVENT, { detail: next }))
}

export function useInstantMint() {
  const [preference, setPreference] = useState<InstantMintPreference>(DEFAULT_PREFERENCE)

  useEffect(() => {
    setPreference(readPreference())

    const handleCustomChange = (event: Event) => {
      const detail = (event as CustomEvent<InstantMintPreference>).detail
      if (detail && typeof detail.enabled === 'boolean') {
        setPreference(detail)
      } else {
        setPreference(readPreference())
      }
    }

    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        setPreference(readPreference())
      }
    }

    window.addEventListener(CHANGE_EVENT, handleCustomChange)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(CHANGE_EVENT, handleCustomChange)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  const setInstantMint = useCallback(
    (enabled: boolean, consentedSats?: number | null) => {
      const current = readPreference()
      const next: InstantMintPreference = {
        enabled,
        consentedSats: enabled
          ? consentedSats !== undefined
            ? consentedSats
            : current.consentedSats
          : null,
      }
      setPreference(next)
      writePreference(next)
    },
    [],
  )

  return {
    isInstantMintEnabled: preference.enabled,
    consentedSats: preference.consentedSats,
    setInstantMint,
  }
}
