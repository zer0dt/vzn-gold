'use client'

import { bsv } from 'scrypt-ts'

const DEFAULT_SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 8,
  asyncTickInterval: 25,
} as const

let bip38ModulePromise: Promise<typeof import('@asoltys/bip38')> | null = null

function loadBip38Module() {
  if (!bip38ModulePromise) {
    bip38ModulePromise = import('@asoltys/bip38')
  }
  return bip38ModulePromise
}

/**
 * Decrypt a BIP38 encrypted private key in the browser.
 * Password never leaves the client.
 */
export async function decryptBip38ToWif(
  encrypted: string,
  passphrase: string,
  onProgress?: (percent: number) => void
): Promise<string> {
  const trimmed = encrypted.trim()
  if (!trimmed) {
    throw new Error('Enter a BIP38 encrypted key')
  }

  const bip38 = await loadBip38Module()
  if (typeof bip38.verify === 'function' && !bip38.verify(trimmed)) {
    throw new Error('That does not look like a valid BIP38 key')
  }

  const { PrivateKey } = await import('@bsv/sdk')
  const result = await bip38.decryptAsync(
    trimmed,
    passphrase,
    (pct: number) => {
      if (typeof pct !== 'number') return
      const normalized = pct <= 1 ? pct * 100 : pct
      onProgress?.(Math.max(0, Math.min(100, Math.floor(normalized))))
    },
    { ...DEFAULT_SCRYPT_PARAMS, asyncTickInterval: 25 }
  )

  const privateKeyBytes =
    result && typeof result === 'object' && 'privateKey' in result
      ? (result as { privateKey: Uint8Array }).privateKey
      : (result as unknown as Uint8Array)

  if (!privateKeyBytes?.length) {
    throw new Error('Failed to decrypt BIP38 key — check the password')
  }

  const pk = new PrivateKey(Array.from(privateKeyBytes))
  return pk.toWif()
}

export function paymentIdentityFromWif(wif: string): {
  wif: string
  address: string
  pkhHex: string
} {
  const priv = bsv.PrivateKey.fromWIF(wif)
  const address = priv.toAddress(bsv.Networks.mainnet)
  return {
    wif,
    address: address.toString(),
    pkhHex: address.hashBuffer.toString('hex'),
  }
}
