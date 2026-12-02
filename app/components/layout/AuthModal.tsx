'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/app/contexts/AuthContext'
import { useToast } from '@/app/hooks/use-toast'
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
  const { toast } = useToast()
  const router = useRouter()
  const [isSubmitting, setIsSubmitting] = useState(false)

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
      setIsSubmitting(false)
    }
  }, [open])

  const handleConnect = async () => {
    setIsSubmitting(true)
    try {
      const result = await loginWithBrc100Wallet()
      if (!result.success) {
        const { dismiss } = toast({
          variant: 'destructive',
          title: 'Wallet not found',
          description:
            result.error ||
            'Could not connect. Install BSV Desktop / Metanet and try again.',
          duration: 5000,
        })
        window.setTimeout(dismiss, 5000)
        return
      }
      onOpenChange(false)
      router.push('/basket')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isSubmitting) return
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent
        liquidGlass
        closeDisabled={isSubmitting}
        onInteractOutside={(event) => {
          if (isSubmitting) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (isSubmitting) event.preventDefault()
        }}
        className="gap-0 w-[calc(100%-1.5rem)] max-w-[380px] p-0 sm:w-full sm:max-w-[400px]"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -top-24 left-1/2 h-44 w-52 -translate-x-1/2 rounded-full bg-amber-400/15 blur-3xl"
        />

        <div className="relative flex flex-col gap-5 px-5 py-6 sm:gap-6 sm:px-7 sm:py-7">
          <DialogHeader className="items-center space-y-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-gradient-to-b from-amber-400/25 to-amber-400/5 text-amber-600 dark:border-amber-400/35 dark:text-amber-300">
              <Wallet className="h-5 w-5" aria-hidden />
            </div>
            <div className="space-y-1">
              <DialogTitle className="font-nordwand text-2xl font-bold tracking-tight text-foreground sm:text-[1.65rem]">
                Sign in with wallet
              </DialogTitle>
              <DialogDescription className="sr-only">
                Sign in with your BRC-100 wallet
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="flex flex-col gap-3">
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={isSubmitting}
              className="group relative inline-flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-full border border-amber-500/70 bg-amber-400/20 px-6 py-3 text-sm font-semibold text-amber-900 shadow-[0_8px_26px_-12px_rgba(245,158,11,0.45),inset_0_1px_0_rgba(255,255,255,0.65)] backdrop-blur-md transition-all hover:scale-[1.01] hover:border-amber-500 hover:bg-amber-400/30 hover:shadow-[0_14px_36px_-14px_rgba(245,158,11,0.52)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 dark:border-amber-400/65 dark:bg-amber-400/15 dark:text-amber-200 dark:shadow-[0_10px_30px_-16px_rgba(245,158,11,0.4),inset_0_1px_0_rgba(255,246,222,0.18)] dark:hover:border-amber-400 dark:hover:bg-amber-400/25 disabled:pointer-events-none disabled:opacity-55"
            >
              <span className="absolute inset-0 bg-gradient-to-r from-amber-400/0 via-amber-400/15 to-amber-400/0 opacity-0 transition-opacity group-hover:opacity-100" />
              <span className="relative flex items-center justify-center gap-2">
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

          <ul className="vzn-liquid-glass-inset grid gap-3 rounded-2xl p-4">
            <li className="flex items-start gap-3 text-left text-sm leading-snug text-foreground/75 dark:text-muted-foreground sm:text-xs">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-400/15 text-amber-700 dark:border-amber-400/25 dark:text-amber-300">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
              </span>
              <span className="pt-1">
                Sign a login challenge — no email or password
              </span>
            </li>
            <li className="flex items-start gap-3 text-left text-sm leading-snug text-foreground/75 dark:text-muted-foreground sm:text-xs">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-400/15 text-amber-700 dark:border-amber-400/25 dark:text-amber-300">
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
