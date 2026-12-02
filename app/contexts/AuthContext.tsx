'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { useRouter } from 'next/navigation'
import { loginIfWalletChanged, loginWithBrc100 } from '@/app/lib/brc100/login'
import { clearBrc100Session } from '@/app/lib/brc100/client'

export type AuthUser = {
  id: string
  ownerAddress: string
  identityPublicKey: string | null
  bapId: string | null
}

interface AuthResult {
  success: boolean
  error?: string
}

interface AuthContextType {
  user: AuthUser | null
  isLoading: boolean
  loginWithBrc100Wallet: () => Promise<AuthResult>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const router = useRouter()
  const [user, setUser] = useState<AuthUser | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let isMounted = true

    const checkSession = async () => {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' })
        if (!isMounted) return
        if (!res.ok) {
          setUser(null)
          return
        }
        const data = (await res.json()) as { user: AuthUser | null }
        setUser(data.user ?? null)
      } catch {
        if (isMounted) setUser(null)
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }

    void checkSession()
    return () => {
      isMounted = false
    }
  }, [])

  // HandCash Desktop can change the unlocked wallet while this tab stays open.
  // On return, compare the live identity key and replace the session if it moved.
  useEffect(() => {
    const sessionKey = user?.identityPublicKey
    if (!sessionKey) return

    let cancelled = false
    let running = false

    const adoptIfChanged = async () => {
      if (cancelled || running) return
      if (document.visibilityState === 'hidden') return
      running = true
      try {
        const result = await loginIfWalletChanged(sessionKey)
        if (!result || cancelled) return
        setUser(result.user)
        router.refresh()
      } catch (error) {
        console.warn('[brc100] wallet switch skipped:', error)
      } finally {
        running = false
      }
    }

    const onVisible = () => {
      void adoptIfChanged()
    }

    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    void adoptIfChanged()

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [router, user?.identityPublicKey])

  const loginWithBrc100Wallet = useCallback(async (): Promise<AuthResult> => {
    try {
      const result = await loginWithBrc100()
      setUser(result.user)
      return { success: true }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Wallet login failed'
      return { success: false, error: message }
    }
  }, [])

  const logout = useCallback(async () => {
    // Clear local session state immediately so UI responds without waiting on cold-start compilation.
    clearBrc100Session({ clearPreference: true })
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('walletAddress')
      sessionStorage.removeItem('ownerAddress')
      sessionStorage.removeItem('walletKey')
      sessionStorage.removeItem('ownerKey')
      sessionStorage.removeItem('ownerPublicKey')
    }
    setUser(null)

    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
      })
    } catch {
      // local state is already cleared
    }
    router.refresh()
  }, [router])

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        loginWithBrc100Wallet,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
