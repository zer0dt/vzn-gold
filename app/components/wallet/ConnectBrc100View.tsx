'use client'

import { useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { LiquidGlassCard } from '@/app/components/ui/liquid-glass-card'
import { Loader2, Wallet } from 'lucide-react'
import { useToast } from '@/app/hooks/use-toast'
import { useAuth } from '@/app/contexts/AuthContext'
import { useWallet } from '@/app/hooks/use-wallet'

type ConnectBrc100ViewProps = {
  onConnected?: () => void
}

export default function ConnectBrc100View({
  onConnected,
}: ConnectBrc100ViewProps) {
  const { user, loginWithBrc100Wallet } = useAuth()
  const { connectBrc100, isConnectingBrc100 } = useWallet()
  const { toast } = useToast()
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  const busy = isConnectingBrc100 || isLoggingIn

  const handleConnect = async () => {
    setIsLoggingIn(true)
    try {
      if (!user) {
        const result = await loginWithBrc100Wallet()
        if (!result.success) {
          const message =
            result.error ||
            'Could not connect to a BRC-100 wallet. Install BSV Desktop / Metanet and try again.'
          const { dismiss } = toast({
            variant: 'destructive',
            title: 'Connection failed',
            description: message,
            duration: 5000,
          })
          window.setTimeout(dismiss, 5000)
          return
        }
      } else {
        const result = await connectBrc100()
        if (!result.success) {
          const message =
            result.error ||
            'Could not connect to a BRC-100 wallet. Install BSV Desktop / Metanet and try again.'
          const { dismiss } = toast({
            variant: 'destructive',
            title: 'Connection failed',
            description: message,
            duration: 5000,
          })
          window.setTimeout(dismiss, 5000)
          return
        }
      }

      toast({
        description: 'BRC-100 wallet connected',
        duration: 2000,
      })
      onConnected?.()
    } finally {
      setIsLoggingIn(false)
    }
  }

  return (
    <div className="flex flex-col items-center justify-center min-h-[55vh] p-4 max-w-md mx-auto">
      <LiquidGlassCard className="w-full rounded-3xl p-6 sm:p-8">
        <div className="flex flex-col items-center gap-6">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-400/15 text-amber-600 dark:border-amber-400/35 dark:text-amber-300">
            <Wallet className="h-7 w-7" />
          </div>
          <div className="text-center space-y-2">
            <h1 className="font-nordwand text-xl font-bold tracking-tight">Connect BRC-100 wallet</h1>
            <p className="text-sm text-muted-foreground">
              Use BSV Desktop, Metanet, or another BRC-100 wallet to sign in, AIP-sign
              posts (app pays fees), and prepare mint UTXOs. Keys stay in your wallet —
              this app never sees them. After connecting, use Prepare UTXOs before locking.
            </p>
          </div>

          <div className="flex flex-col w-full gap-3">
            <Button
              onClick={() => void handleConnect()}
              disabled={busy}
              className="w-full rounded-full"
            >
              {busy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Connecting…
                </>
              ) : (
                'Connect BRC-100'
              )}
            </Button>
          </div>
        </div>
      </LiquidGlassCard>
    </div>
  )
}
