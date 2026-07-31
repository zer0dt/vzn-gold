'use client'

import { Button } from '@/app/components/ui/button'
import { KeyRound, Wallet } from 'lucide-react'

type WalletChooserViewProps = {
  onChooseBuiltin: () => void
  onChooseBrc100: () => void
}

export default function WalletChooserView({
  onChooseBuiltin,
  onChooseBrc100,
}: WalletChooserViewProps) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[50vh] p-6 gap-8 max-w-lg mx-auto">
      <div className="text-center space-y-2">
        <h1 className="text-xl font-semibold tracking-tight">Choose a basket</h1>
        <p className="text-sm text-muted-foreground">
          Sign posts and fund lock-like mints with either the built-in dual-key basket or a BRC-100
          wallet.
        </p>
      </div>

      <div className="grid w-full gap-3">
        <button
          type="button"
          onClick={onChooseBuiltin}
          className="flex items-start gap-4 rounded-xl border border-border/80 bg-card/40 p-4 text-left transition hover:border-amber-500/50 hover:bg-amber-500/5"
        >
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
            <KeyRound className="h-5 w-5" />
          </span>
          <span className="space-y-1">
            <span className="block font-medium">Built-in basket</span>
            <span className="block text-sm text-muted-foreground">
              Create encrypted owner + payment keys stored on your profile. Unlock with password or
              passkey.
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={onChooseBrc100}
          className="flex items-start gap-4 rounded-xl border border-border/80 bg-card/40 p-4 text-left transition hover:border-amber-500/50 hover:bg-amber-500/5"
        >
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Wallet className="h-5 w-5" />
          </span>
          <span className="space-y-1">
            <span className="block font-medium">BRC-100 wallet</span>
            <span className="block text-sm text-muted-foreground">
              Connect BSV Desktop / Metanet. Keys never leave your wallet; mints use createAction +
              signAction.
            </span>
          </span>
        </button>
      </div>

      <Button variant="ghost" className="text-muted-foreground" disabled>
        You can switch later by unlinking your basket
      </Button>
    </div>
  )
}
