'use client'

import {
  createContext,
  resolveCurrentKeyId,
  type OneSatContext,
} from '@1sat/actions'
import { OneSatServices } from '@1sat/client'
import { BRC100_BAP_KEY_ID } from '@/app/lib/brc100/constants'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'

/** Shared OneSatContext for @1sat/actions calls against the BRC-100 substrate. */
export function getOneSatCtx(): OneSatContext {
  const wallet = getBrc100WalletClient()
  return createContext(wallet, {
    chain: 'main',
    services: new OneSatServices('main'),
    // Run apply locally (sigma anchor, etc.). Metanet has no 1Sat permission
    // module to do it; wallet proxy strips reserved `p 1sat` names.
    isBaseWallet: true,
  })
}

/**
 * Current BAP signing key (`identity-{N}` from highest seq), per @1sat/actions.
 * Falls back to `identity-0` when no ID has been published yet.
 */
export async function resolveBapSigningKeyId(): Promise<string> {
  try {
    return await resolveCurrentKeyId(getOneSatCtx())
  } catch {
    return BRC100_BAP_KEY_ID
  }
}
