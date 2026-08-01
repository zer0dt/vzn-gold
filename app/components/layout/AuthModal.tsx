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
import { vznGoldTitleGradientClassName } from '@/app/lib/vznGoldTitleGradient'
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
      <DialogContent className="overflow-hidden border-amber-400/25 bg-background/95 p-0 shadow-[0_0_0_1px_rgba(251,191,36,0.12),0_24px_80px_-24px_rgba(0,0,0,0.55)] backdrop-blur-xl sm:max-w-[420px]">
        {/* Atmosphere */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/70 to-transparent"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -top-28 left-1/2 h-56 w-56 -translate-x-1/2 rounded-full bg-amber-400/20 blur-3xl"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute -bottom-20 right-0 h-40 w-40 rounded-full bg-amber-500/10 blur-3xl"
        />

        <div className="relative flex flex-col px-6 pb-6 pt-10 sm:px-8 sm:pb-8 sm:pt-12">
          <DialogHeader className="items-center space-y-0 text-center sm:text-center">
            <DialogTitle
              className={`inline-block overflow-visible pb-1 font-vzn-headings text-4xl font-normal leading-[1.2] tracking-tight sm:text-[2.75rem] ${vznGoldTitleGradientClassName}`}
            >
              VZN.gold
            </DialogTitle>
            <DialogDescription className="sr-only">
              Sign in with your BRC-100 wallet
            </DialogDescription>
          </DialogHeader>

          <div className="mt-8 flex flex-col gap-3">
            {error ? (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-center text-sm text-destructive"
              >
                {error}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={isSubmitting}
              className="group relative inline-flex w-full items-center justify-center gap-2 overflow-hidden rounded-full border-2 border-amber-400 bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 px-6 py-3.5 text-sm font-semibold text-black shadow-[0_12px_36px_-12px_rgba(245,158,11,0.65)] transition-all hover:scale-[1.015] hover:shadow-[0_16px_44px_-12px_rgba(245,158,11,0.8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 disabled:pointer-events-none disabled:opacity-60 animate-pulse-orange"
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

            <p className="text-center font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
              BSV Desktop · Metanet · compatible wallets
            </p>
          </div>

          <ul className="mt-7 grid gap-2 border-t border-border/50 pt-5">
            <li className="flex items-start gap-2.5 text-left text-xs text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
              <span>Sign a one-time challenge — no email or password</span>
            </li>
            <li className="flex items-start gap-2.5 text-left text-xs text-muted-foreground">
              <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
              <span>Private keys stay in your BRC-100 wallet</span>
            </li>
          </ul>
        </div>
      </DialogContent>
    </Dialog>
  )
}
