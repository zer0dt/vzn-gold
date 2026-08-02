'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/app/contexts/AuthContext'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog'
import { KeyRound, Loader2, ShieldCheck, Wallet } from 'lucide-react'

interface AuthModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export default function AuthModal({ open, onOpenChange }: AuthModalProps) {
  const { loginWithBrc100Wallet } = useAuth()
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.body.dataset.authModalOpen = open ? 'true' : 'false'
    window.dispatchEvent(new Event('auth-modal-visibility-change'))
    return () => {
      document.body.dataset.authModalOpen = 'false'
      window.dispatchEvent(new Event('auth-modal-visibility-change'))
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      setError(null)
      setIsSubmitting(false)
    }
  }, [open])

  const handleConnect = async () => {
    setError(null)
    setIsSubmitting(true)
    try {
      const result = await loginWithBrc100Wallet()
      if (!result.success) {
        setError(
          result.error ||
            'Could not connect. Install BSV Desktop / Metanet and try again.'
        )
        return
      }
      onOpenChange(false)
      router.push('/basket')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-[360px] overflow-hidden rounded-2xl border-amber-400/25 bg-background/95 p-0 shadow-[0_0_0_1px_rgba(251,191,36,0.12),0_24px_80px_-24px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:w-full sm:max-w-[400px]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/70 to-transparent"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-44 w-44 -translate-x-1/2 rounded-full bg-amber-400/18 blur-3xl"
        />

        <div className="relative flex flex-col gap-6 px-5 py-7 sm:gap-7 sm:px-7 sm:py-8">
          <DialogHeader className="items-center space-y-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 ring-1 ring-amber-400/25 dark:text-amber-400">
              <Wallet className="h-5 w-5" aria-hidden />
            </div>
            <div className="space-y-1.5">
              <DialogTitle className="font-vzn-headings text-2xl font-normal tracking-tight text-foreground sm:text-[1.65rem]">
                Sign in with wallet
              </DialogTitle>
              <DialogDescription className="sr-only">
                Sign in with your BRC-100 wallet
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-center text-sm leading-snug text-destructive"
              >
                {error}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={isSubmitting}
              className="group relative inline-flex min-h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-full border-2 border-amber-400 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 px-5 py-3 text-[15px] font-semibold text-black shadow-[0_12px_36px_-12px_rgba(245,158,11,0.65)] transition-all hover:scale-[1.015] hover:shadow-[0_16px_44px_-12px_rgba(245,158,11,0.8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 disabled:pointer-events-none disabled:opacity-60 animate-pulse-orange sm:text-sm"
            >
              <span
                aria-hidden
                className="absolute inset-0 bg-gradient-to-r from-amber-300 via-amber-200 to-amber-300 opacity-0 transition-opacity group-hover:opacity-100"
              />
              <span className="relative z-10 inline-flex items-center gap-2">
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Waiting for wallet…
                  </>
                ) : (
                  <>
                    <Wallet className="h-4 w-4" />
                    Continue with BRC-100
                  </>
                )}
              </span>
            </button>
          </div>

          <ul className="grid gap-3 border-t border-border/50 pt-5">
            <li className="flex items-start gap-3 text-left text-sm leading-snug text-muted-foreground sm:text-xs">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              </span>
              <span className="pt-1">
                Sign a one-time challenge — no email or password
              </span>
            </li>
            <li className="flex items-start gap-3 text-left text-sm leading-snug text-muted-foreground sm:text-xs">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600 dark:text-amber-400">
                <KeyRound className="h-3.5 w-3.5" aria-hidden />
              </span>
              <span className="pt-1">Private keys stay in your BRC-100 wallet</span>
            </li>
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}
