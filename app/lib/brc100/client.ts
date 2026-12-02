'use client'

import { PublicKey, WalletClient } from '@bsv/sdk'
import {
  BRC100_BALANCE_BASKETS,
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
  BRC100_CHANGE_BASKET,
  BRC100_IDENTITY_PUBKEY_KEY,
  BRC100_SPEC_OP_WALLET_BALANCE,
  WALLET_MODE_LOCAL_STORAGE_KEY,
  WALLET_MODE_STORAGE_KEY,
  type WalletMode,
} from '@/app/lib/brc100/constants'

export type Brc100Connection = {
  wallet: WalletClient
  identityPublicKey: string
  ownerAddress: string
  paymentAddress: string
}

let walletClient: WalletClient | null = null

/**
 * `@1sat/actions` uses BRC-111 / BRC-98 reserved `p 1sat …` names for labels,
 * baskets, and protocolIDs so WalletPermissionsManager can route into the 1Sat
 * permission module. Metanet / wallet-toolbox substrates that don't install
 * that module reject them (`Unsupported P-label/P-module scheme: p 1sat`).
 *
 * Rewrite to ordinary BRC-100 names. Bare `1sat` is only 4 chars and fails
 * the protocol-name minimum (5), so the scheme becomes `onesat`:
 *   `[0,'p 1sat']` → `[0,'onesat']`
 *   `p 1sat ordinals` → `onesat ordinals`
 *   `p 1sat action` → `onesat action`
 *
 * Must be applied consistently on write paths (including customInstructions)
 * so later spends use the same rewritten protocolID/keyID pair.
 */
const P1SAT_SCHEME = '1sat'
const P1SAT_REWRITE = 'onesat'

function rewriteReservedPName(name: string): string {
  if (name === `p ${P1SAT_SCHEME}` || name === P1SAT_SCHEME) {
    return P1SAT_REWRITE
  }
  if (name.startsWith(`p ${P1SAT_SCHEME} `)) {
    return `${P1SAT_REWRITE} ${name.slice(`p ${P1SAT_SCHEME} `.length)}`
  }
  // Idempotent if a prior wrap already rewrote to onesat…
  if (name === P1SAT_REWRITE || name.startsWith(`${P1SAT_REWRITE} `)) {
    return name
  }
  // Other unknown p-modules: drop reserved prefix only.
  if (name.startsWith('p ')) return name.slice(2)
  return name
}

function sanitizeProtocolID(
  protocolID: unknown
): [number, string] | unknown {
  if (
    Array.isArray(protocolID) &&
    protocolID.length >= 2 &&
    typeof protocolID[0] === 'number' &&
    typeof protocolID[1] === 'string'
  ) {
    return [protocolID[0], rewriteReservedPName(protocolID[1])]
  }
  return protocolID
}

function sanitizeCustomInstructions(
  customInstructions: unknown
): unknown {
  if (typeof customInstructions !== 'string' || !customInstructions) {
    return customInstructions
  }
  try {
    const parsed = JSON.parse(customInstructions) as {
      protocolID?: unknown
      [key: string]: unknown
    }
    if (!parsed || typeof parsed !== 'object') return customInstructions
    if (parsed.protocolID === undefined) return customInstructions
    return JSON.stringify({
      ...parsed,
      protocolID: sanitizeProtocolID(parsed.protocolID),
    })
  } catch {
    return customInstructions
  }
}

function sanitizeOutputLike(output: unknown): unknown {
  if (!output || typeof output !== 'object') return output
  const out = output as Record<string, unknown>
  const next: Record<string, unknown> = { ...out }

  if (typeof out.basket === 'string') {
    next.basket = rewriteReservedPName(out.basket)
  }
  if (out.customInstructions !== undefined) {
    next.customInstructions = sanitizeCustomInstructions(out.customInstructions)
  }

  // internalizeAction: basket lives under insertionRemittance
  if (out.insertionRemittance && typeof out.insertionRemittance === 'object') {
    const remit = out.insertionRemittance as Record<string, unknown>
    next.insertionRemittance = {
      ...remit,
      ...(typeof remit.basket === 'string'
        ? { basket: rewriteReservedPName(remit.basket) }
        : {}),
      ...(remit.customInstructions !== undefined
        ? {
            customInstructions: sanitizeCustomInstructions(
              remit.customInstructions
            ),
          }
        : {}),
    }
  }

  return next
}

function sanitizeCreateActionArgs<T extends Record<string, unknown>>(args: T): T {
  const next: Record<string, unknown> = { ...args }

  if (Array.isArray(args.labels)) {
    next.labels = args.labels.map((label) =>
      typeof label === 'string' ? rewriteReservedPName(label) : label
    )
  }

  if (Array.isArray(args.outputs)) {
    next.outputs = args.outputs.map(sanitizeOutputLike)
  }

  return next as T
}

function sanitizeProtocolArgs<T extends Record<string, unknown>>(args: T): T {
  if (!('protocolID' in args)) return args
  return {
    ...args,
    protocolID: sanitizeProtocolID(args.protocolID),
  }
}

function sanitizeBasketArgs<T extends Record<string, unknown>>(args: T): T {
  if (typeof args.basket !== 'string') return args
  return { ...args, basket: rewriteReservedPName(args.basket) }
}

const CREATE_ACTION_METHODS = new Set([
  'createAction',
  'internalizeAction',
  'listActions',
])

const PROTOCOL_METHODS = new Set([
  'getPublicKey',
  'createSignature',
  'verifySignature',
  'createHmac',
  'verifyHmac',
  'encrypt',
  'decrypt',
  'revealKeyLinkage',
  'revealCounterpartyKeyLinkage',
])

const BASKET_METHODS = new Set(['listOutputs', 'relinquishOutput'])

/** Proxy that rewrites reserved `p 1sat …` names for non-1Sat wallets. */
function wrapWalletForRemotePModules(wallet: WalletClient): WalletClient {
  return new Proxy(wallet, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof prop !== 'string' || typeof value !== 'function') {
        return value
      }

      if (CREATE_ACTION_METHODS.has(prop)) {
        return (args: Record<string, unknown>) =>
          value.call(target, sanitizeCreateActionArgs(args ?? {}))
      }
      if (PROTOCOL_METHODS.has(prop)) {
        return (args: Record<string, unknown>) =>
          value.call(target, sanitizeProtocolArgs(args ?? {}))
      }
      if (BASKET_METHODS.has(prop)) {
        return (args: Record<string, unknown>) =>
          value.call(target, sanitizeBasketArgs(args ?? {}))
      }

      return value.bind(target)
    },
  })
}

export function getWalletMode(): WalletMode | null {
  if (typeof window === 'undefined') return null
  const sessionMode = sessionStorage.getItem(WALLET_MODE_STORAGE_KEY)
  if (sessionMode === 'brc100') return sessionMode
  const localMode = localStorage.getItem(WALLET_MODE_LOCAL_STORAGE_KEY)
  if (localMode === 'brc100') return localMode
  // Drop legacy builtin preference if present.
  if (sessionMode === 'builtin') sessionStorage.removeItem(WALLET_MODE_STORAGE_KEY)
  if (localMode === 'builtin') localStorage.removeItem(WALLET_MODE_LOCAL_STORAGE_KEY)
  return null
}

export function setWalletMode(mode: WalletMode | null): void {
  if (typeof window === 'undefined') return
  if (!mode) {
    sessionStorage.removeItem(WALLET_MODE_STORAGE_KEY)
    localStorage.removeItem(WALLET_MODE_LOCAL_STORAGE_KEY)
    return
  }
  sessionStorage.setItem(WALLET_MODE_STORAGE_KEY, mode)
  localStorage.setItem(WALLET_MODE_LOCAL_STORAGE_KEY, mode)
}

export function getBrc100WalletClient(): WalletClient {
  if (!walletClient) {
    const originator =
      typeof window !== 'undefined' ? window.location.hostname : undefined
    walletClient = wrapWalletForRemotePModules(
      new WalletClient('auto', originator)
    )
  }
  return walletClient
}

export type Brc100Balance = {
  satoshis: number
  /** Baskets that responded successfully (permission granted / accessible). */
  baskets: string[]
}

export function clearBrc100Session(options?: { clearPreference?: boolean }): void {
  if (typeof window === 'undefined') return
  sessionStorage.removeItem(WALLET_MODE_STORAGE_KEY)
  sessionStorage.removeItem(BRC100_IDENTITY_PUBKEY_KEY)
  sessionStorage.removeItem('ownerAddress')
  sessionStorage.removeItem('walletAddress')
  sessionStorage.removeItem('ownerKey')
  sessionStorage.removeItem('walletKey')
  sessionStorage.removeItem('ownerPublicKey')
  // Only drop the durable preference on explicit unlink/logout.
  if (options?.clearPreference) {
    localStorage.removeItem(WALLET_MODE_LOCAL_STORAGE_KEY)
  }
  walletClient = null
  void import('@/app/lib/brc100/funding').then(({ clearBrc100FundingIdentity }) => {
    clearBrc100FundingIdentity()
  })
}

/**
 * Connect to a BRC-100 wallet substrate and resolve owner/payment addresses.
 * - owner: BAP identity key (AIP signing + token rewards)
 * - payment: derived mint funding address (see BRC100_FUNDING_PROTOCOL_ID)
 *
 * Payment is deliberately NOT the master identity address: mints have to be
 * built and funded by the app, so the payment address must be one the app can
 * select UTXOs for and the wallet can still sign via `createSignature`.
 */
export async function connectBrc100Wallet(): Promise<Brc100Connection> {
  const wallet = getBrc100WalletClient()
  try {
    await wallet.connectToSubstrate()
  } catch (error) {
    if (error instanceof Error && /no wallet available/i.test(error.message)) {
      throw new Error('Please install a BRC-100 wallet to continue.')
    }
    throw error
  }
  await wallet.waitForAuthentication({})

  const { getBrc100FundingIdentity } = await import('@/app/lib/brc100/funding')

  const [{ publicKey: bapPublicKey }, { publicKey: identityPublicKey }, funding] =
    await Promise.all([
      wallet.getPublicKey({
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID: BRC100_BAP_KEY_ID,
        counterparty: 'self',
        forSelf: true,
      }),
      wallet.getPublicKey({ identityKey: true }),
      getBrc100FundingIdentity(),
    ])

  const ownerAddress = PublicKey.fromString(bapPublicKey).toAddress()
  const paymentAddress = funding.address

  if (typeof window !== 'undefined') {
    setWalletMode('brc100')
    sessionStorage.setItem(BRC100_IDENTITY_PUBKEY_KEY, identityPublicKey)
    sessionStorage.setItem('ownerAddress', ownerAddress)
    sessionStorage.setItem('walletAddress', paymentAddress)
    // Clear any stale local WIF secrets from older app versions.
    sessionStorage.removeItem('ownerKey')
    sessionStorage.removeItem('walletKey')
    sessionStorage.setItem('ownerPublicKey', bapPublicKey)
  }

  return {
    wallet,
    identityPublicKey,
    ownerAddress,
    paymentAddress,
  }
}

/**
 * Identity key of whichever wallet HandCash Desktop is unlocked as.
 * Returns null when the bridge is down or the user dismisses the prompt.
 * Does not sign anything — callers compare this to the session before re-login.
 */
export async function readConnectedIdentityPublicKey(): Promise<string | null> {
  if (typeof window === 'undefined') return null
  try {
    const wallet = getBrc100WalletClient()
    await wallet.connectToSubstrate()
    const { publicKey } = await wallet.getPublicKey({ identityKey: true })
    const key = publicKey?.trim()
    return key || null
  } catch (error) {
    console.warn('[brc100] identity probe skipped:', error)
    return null
  }
}

/**
 * Re-attach to the BRC-100 substrate after a tab reopen.
 * No session secrets needed — the desktop wallet still holds the keys.
 */
export async function restoreBrc100Session(): Promise<Brc100Connection | null> {
  if (typeof window === 'undefined') return null

  try {
    // Same path as connect: substrate + auth, then resolve addresses.
    return await connectBrc100Wallet()
  } catch (error) {
    console.warn('[brc100] restore session failed:', error)
    return null
  }
}

async function sumListedBasketOutputs(
  wallet: WalletClient,
  basket: string
): Promise<number> {
  let offset = 0
  let satoshis = 0
  let reportedCount = Number.POSITIVE_INFINITY

  while (offset < reportedCount) {
    const listed = await wallet.listOutputs({
      basket,
      limit: 10000,
      offset,
      seekPermission: true,
    })
    reportedCount = Number(listed.totalOutputs) || 0
    const batch = listed.outputs ?? []
    if (batch.length === 0) {
      break
    }
    satoshis += batch.reduce((sum, output) => sum + (output.satoshis ?? 0), 0)
    offset += batch.length
    // Guard against wallets that don't advance pagination
    if (offset >= 100000) {
      break
    }
  }

  return satoshis
}

async function queryBasketSatoshis(
  wallet: WalletClient,
  basket: string
): Promise<number> {
  // Prefer enumerating the real basket. Do NOT trust an empty
  // `balance <basket>` response as BRC-112 — many wallets treat that string as
  // a literal empty basket and return { totalOutputs: 0, outputs: [] }.
  try {
    return await sumListedBasketOutputs(wallet, basket)
  } catch (listError) {
    console.warn(`[brc100] listOutputs(${basket}) failed:`, listError)
  }

  try {
    const balanceResult = await wallet.listOutputs({
      basket: `balance ${basket}`,
      seekPermission: true,
    })
    const outputCount = balanceResult.outputs?.length ?? 0
    // Only accept BRC-112 when outputs are empty AND totalOutputs looks like a sum.
    if (outputCount === 0 && Number(balanceResult.totalOutputs) > 0) {
      return Number(balanceResult.totalOutputs)
    }
    if (outputCount > 0) {
      return balanceResult.outputs.reduce(
        (sum, output) => sum + (output.satoshis ?? 0),
        0
      )
    }
  } catch (balanceError) {
    console.warn(`[brc100] balance ${basket} failed:`, balanceError)
  }

  return 0
}

/**
 * Ask the BRC-100 wallet for spendable change-pool balance.
 *
 * Apps cannot `listOutputs({ basket: 'default' })` — that basket is admin-only.
 * Use the wallet-toolbox balance special-op (or BRC-112 `balance default`) instead;
 * `createAction` still spends from the default pool under the hood.
 */
export async function getBrc100DetailedBalance(): Promise<Brc100Balance> {
  const wallet = getBrc100WalletClient()
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  const errors: string[] = []

  // 1) wallet-toolbox special op: totalOutputs = satoshi sum of default change pool
  try {
    const specOp = await wallet.listOutputs({
      basket: BRC100_SPEC_OP_WALLET_BALANCE,
      seekPermission: true,
    })
    const outputCount = specOp.outputs?.length ?? 0
    const total = Number(specOp.totalOutputs) || 0
    console.log('[brc100] specOpWalletBalance:', { total, outputCount })
    if (outputCount === 0) {
      // totalOutputs is the satoshi sum (may be 0 when empty).
      return { satoshis: total, baskets: [BRC100_CHANGE_BASKET] }
    }
    const satoshis = specOp.outputs.reduce(
      (sum, output) => sum + (output.satoshis ?? 0),
      0
    )
    return { satoshis, baskets: [BRC100_CHANGE_BASKET] }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errors.push(`specOp: ${message}`)
    console.warn('[brc100] specOpWalletBalance failed:', error)
  }

  // 2) BRC-112 virtual query: `balance <basket>`
  try {
    const balanceResult = await wallet.listOutputs({
      basket: `balance ${BRC100_CHANGE_BASKET}`,
      seekPermission: true,
    })
    const outputCount = balanceResult.outputs?.length ?? 0
    const total = Number(balanceResult.totalOutputs) || 0
    console.log('[brc100] balance default:', { total, outputCount })
    if (outputCount === 0) {
      return { satoshis: total, baskets: [BRC100_CHANGE_BASKET] }
    }
    if (outputCount > 0) {
      const satoshis = balanceResult.outputs.reduce(
        (sum, output) => sum + (output.satoshis ?? 0),
        0
      )
      return { satoshis, baskets: [BRC100_CHANGE_BASKET] }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errors.push(`balance default: ${message}`)
    console.warn('[brc100] balance default failed:', error)
  }

  // 3) Fallbacks for non-toolbox wallets (never listOutputs('default') — admin-only)
  let satoshis = 0
  const baskets: string[] = []

  for (const basket of BRC100_BALANCE_BASKETS) {
    if (basket === BRC100_CHANGE_BASKET) continue
    try {
      const basketSats = await queryBasketSatoshis(wallet, basket)
      console.log('[brc100] basket balance:', { basket, basketSats })
      satoshis += basketSats
      baskets.push(basket)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      errors.push(`${basket}: ${message}`)
      console.warn(`[brc100] basket ${basket} inaccessible:`, error)
    }
  }

  if (baskets.length === 0) {
    throw new Error(
      errors[0] ||
        'Could not read wallet spendable balance. Approve the balance permission and try again.'
    )
  }

  return { satoshis, baskets }
}

export async function getBrc100BalanceSatoshis(): Promise<number> {
  const { satoshis } = await getBrc100DetailedBalance()
  return satoshis
}
