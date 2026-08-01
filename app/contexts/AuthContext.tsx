'use client'

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { loginWithBrc100 } from '@/app/lib/brc100/login'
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
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      })
    } catch {
      // still clear local state
    }
    clearBrc100Session()
    if (typeof window !== 'undefined') {
      sessionStorage.removeItem('walletAddress')
      sessionStorage.removeItem('ownerAddress')
      sessionStorage.removeItem('walletKey')
      sessionStorage.removeItem('ownerKey')
      sessionStorage.removeItem('ownerPublicKey')
    }
    setUser(null)
  }, [])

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
