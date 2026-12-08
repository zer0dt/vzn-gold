import fs from 'node:fs'
import path from 'node:path'
import {
  PrivateKey,
  Script,
  Transaction,
  type CreateActionArgs,
  type CreateActionResult,
  type WalletInterface,
} from '@bsv/sdk'
import { Setup, type Chain, type SetupEnv, type SetupWalletKnex } from '@bsv/wallet-toolbox'

export type ServerWalletChain = Chain
export type EnvLike = Record<string, string | undefined>

export type ServerWalletConfig = {
  rootKeyHex: string
  identityKey: string
  dbPath: string
  chain: ServerWalletChain
  desiredUtxos: number
  minUtxoValue: number
  databaseName: string
  taalApiKey: string
}

export type ServerWalletInstance = SetupWalletKnex & {
  dbPath: string
  desiredUtxos: number
  minUtxoValue: number
}

export type ServerWalletStatus = {
  identityKey: string
  chain: ServerWalletChain
  dbPath: string
  balanceSats: number
  spendableUtxos: number
  desiredUtxos: number
  minUtxoValue: number
}

export type SponsorOpReturnResult = {
  txid: string
  rawTxHex: string
}

const DEFAULT_DEV_DB_PATH = path.resolve(
  /* turbopackIgnore: true */ process.cwd(),
  '.data',
  'server-wallet.sqlite'
)
const DEFAULT_DEV_DESIRED_UTXOS = 5
const DEFAULT_PROD_DESIRED_UTXOS = 40
const DEFAULT_MIN_UTXO_VALUE = 1000
const DEFAULT_DATABASE_NAME = 'vzn_server_wallet'

const globalServerWallet = globalThis as typeof globalThis & {
  __vznServerWalletPromise?: Promise<ServerWalletInstance>
}

function assertServerRuntime(): void {
  if (typeof window !== 'undefined') {
    throw new Error('server-wallet can only be used on the server')
  }
}

/**
 * Parse a server root private key from either 64-char hex or WIF format.
 */
export function parseServerPrivateKey(rawKey: string): PrivateKey {
  const trimmed = rawKey.trim()
  if (!trimmed) {
    throw new Error('SERVER_WALLET_PRIVATE_KEY is empty')
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return PrivateKey.fromHex(trimmed)
  }
  return PrivateKey.fromWif(trimmed)
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function isServerWalletConfigured(env: EnvLike = process.env): boolean {
  return Boolean(env.SERVER_WALLET_PRIVATE_KEY?.trim())
}

export function resolveServerWalletConfig(
  overrides?: Partial<ServerWalletConfig>,
  env: EnvLike = process.env
): ServerWalletConfig {
  const rawKey = overrides?.rootKeyHex ?? env.SERVER_WALLET_PRIVATE_KEY
  if (!rawKey?.trim()) {
    throw new Error('SERVER_WALLET_PRIVATE_KEY is not configured')
  }

  const privateKey = parseServerPrivateKey(rawKey)
  const rootKeyHex = privateKey.toHex()
  const identityKey = overrides?.identityKey ?? privateKey.toPublicKey().toString()

  const rawChain = overrides?.chain ?? env.SERVER_WALLET_CHAIN ?? 'main'
  const chain: ServerWalletChain = rawChain === 'test' ? 'test' : 'main'

  const isProd = env.NODE_ENV === 'production'
  const dbPath = path.resolve(
    /* turbopackIgnore: true */
    overrides?.dbPath ?? env.SERVER_WALLET_DB_PATH?.trim() ?? DEFAULT_DEV_DB_PATH
  )
  const desiredUtxos =
    overrides?.desiredUtxos ??
    parsePositiveInt(
      env.SERVER_WALLET_DESIRED_UTXOS,
      isProd ? DEFAULT_PROD_DESIRED_UTXOS : DEFAULT_DEV_DESIRED_UTXOS
    )
  const minUtxoValue =
    overrides?.minUtxoValue ??
    parsePositiveInt(env.SERVER_WALLET_MIN_UTXO_VALUE, DEFAULT_MIN_UTXO_VALUE)
  const databaseName =
    overrides?.databaseName ?? env.SERVER_WALLET_DB_NAME?.trim() ?? DEFAULT_DATABASE_NAME
  const taalApiKey = overrides?.taalApiKey ?? env.TAAL_API_KEY?.trim() ?? ''

  return {
    rootKeyHex,
    identityKey,
    dbPath,
    chain,
    desiredUtxos,
    minUtxoValue,
    databaseName,
    taalApiKey,
  }
}

/**
 * Create a standalone BRC-100 SQLite-backed server wallet instance.
 * Exported primarily for unit tests and CLI scripts; runtime routes should call `getServerWallet()`.
 */
export async function createServerWalletInstance(
  overrides?: Partial<ServerWalletConfig>,
  env: EnvLike = process.env
): Promise<ServerWalletInstance> {
  assertServerRuntime()

  const config = resolveServerWalletConfig(overrides, env)
  fs.mkdirSync(path.dirname(config.dbPath), { recursive: true })

  const setupEnv: SetupEnv = {
    chain: config.chain,
    identityKey: config.identityKey,
    identityKey2: config.identityKey,
    filePath: config.dbPath,
    taalApiKey: config.taalApiKey,
    devKeys: { [config.identityKey]: config.rootKeyHex },
    mySQLConnection: '',
  }

  const setup = await Setup.createWalletSQLite({
    env: setupEnv,
    rootKeyHex: config.rootKeyHex,
    filePath: config.dbPath,
    databaseName: config.databaseName,
  })

  // Enable SQLite WAL mode + busy timeout for smooth concurrent request handling.
  await setup.activeStorage.knex.raw('PRAGMA journal_mode = WAL')
  await setup.activeStorage.knex.raw('PRAGMA busy_timeout = 5000')
  await setup.activeStorage.knex.raw('PRAGMA synchronous = NORMAL')

  // Tune the default change basket so concurrent createAction calls have a pool
  // of independent UTXOs instead of contending on a single change output.
  const baskets = await setup.activeStorage.findOrInsertOutputBasketsBulk(setup.userId, [
    'default',
  ])
  const defaultBasket = baskets.default
  if (
    defaultBasket &&
    (defaultBasket.numberOfDesiredUTXOs !== config.desiredUtxos ||
      defaultBasket.minimumDesiredUTXOValue !== config.minUtxoValue)
  ) {
    await setup.activeStorage.updateOutputBasket(defaultBasket.basketId, {
      numberOfDesiredUTXOs: config.desiredUtxos,
      minimumDesiredUTXOValue: config.minUtxoValue,
    })
  }

  return {
    ...setup,
    dbPath: config.dbPath,
    desiredUtxos: config.desiredUtxos,
    minUtxoValue: config.minUtxoValue,
  }
}

/**
 * Start the wallet-toolbox Monitor so mined change UTXOs receive Merkle proofs in SQLite
 * (`proven_txs`) and BEEF ancestor chains reset to depth 0 instead of hitting the 12-deep limit.
 */
function ensureServerWalletMonitorStarted(instance: ServerWalletInstance): void {
  const monitor = instance.monitor
  if (!monitor || monitor._tasksRunning) return

  if (monitor._tasks.length === 0) {
    monitor.addDefaultTasks()
  }

  // `startTasks()` resolves only after `stopTasks()` is called, so run detached.
  void monitor.startTasks().catch((error) => {
    console.warn('[server-wallet] Monitor loop exited with error:', error)
  })
}

/**
 * Process-wide BRC-100 server wallet singleton (survives Next.js dev HMR).
 */
export function getServerWallet(): Promise<ServerWalletInstance> {
  assertServerRuntime()

  if (!globalServerWallet.__vznServerWalletPromise) {
    const promise = createServerWalletInstance()
      .then((instance) => {
        ensureServerWalletMonitorStarted(instance)
        return instance
      })
      .catch((error) => {
        if (globalServerWallet.__vznServerWalletPromise === promise) {
          delete globalServerWallet.__vznServerWalletPromise
        }
        throw error
      })
    globalServerWallet.__vznServerWalletPromise = promise
  }

  return globalServerWallet.__vznServerWalletPromise
}

/**
 * Reset the cached singleton (for tests or clean shutdown).
 */
export async function resetServerWalletForTests(): Promise<void> {
  const existing = globalServerWallet.__vznServerWalletPromise
  delete globalServerWallet.__vznServerWalletPromise
  if (existing) {
    try {
      const instance = await existing
      instance.monitor?.stopTasks()
      await instance.monitor?.destroy().catch(() => {})
      await instance.wallet.destroy()
    } catch {
      // ignore teardown errors
    }
  }
}

/**
 * Sponsor one or more 0-sat OP_RETURN outputs using a BRC-100 WalletInterface.
 * Extracts the raw transaction hex from the returned AtomicBEEF so callers can
 * immediately ingest the transaction into a local overlay (e.g. 1sat-stack).
 */
export async function sponsorOpReturnWithWallet(
  wallet: Pick<WalletInterface, 'createAction'>,
  params: {
    opReturnScripts: Script[]
    description: string
  }
): Promise<SponsorOpReturnResult> {
  if (!params.opReturnScripts.length) {
    throw new Error('At least one OP_RETURN script is required')
  }

  const args: CreateActionArgs = {
    description: params.description,
    outputs: params.opReturnScripts.map((script, index) => ({
      satoshis: 0,
      lockingScript: script.toHex(),
      outputDescription:
        params.opReturnScripts.length === 1
          ? 'BSocial + AIP payload'
          : `BSocial + AIP payload #${index + 1}`,
    })),
    options: {
      randomizeOutputs: false,
      acceptDelayedBroadcast: false,
    },
  }

  const result: CreateActionResult = await wallet.createAction(args)

  if (!result.tx || result.tx.length === 0) {
    throw new Error(
      `Server wallet createAction did not return AtomicBEEF bytes (txid: ${result.txid ?? 'unknown'})`
    )
  }

  const parsedTx = Transaction.fromAtomicBEEF(result.tx)
  const rawTxHex = parsedTx.toHex()
  const txid = result.txid || parsedTx.id('hex')

  return { txid, rawTxHex }
}

/**
 * High-level helper used by /api/sign-and-pay to fund & broadcast OP_RETURN posts/replies.
 */
export async function sponsorOpReturnAction(params: {
  opReturnScripts: Script[]
  description: string
}): Promise<SponsorOpReturnResult> {
  const { wallet } = await getServerWallet()
  return sponsorOpReturnWithWallet(wallet, params)
}

/**
 * Return current balance and spendable UTXO pool metrics for the server wallet.
 */
export async function getServerWalletStatus(
  instance?: ServerWalletInstance
): Promise<ServerWalletStatus> {
  const sw = instance ?? (await getServerWallet())
  const spendable = await sw.activeStorage.findOutputs({
    partial: { userId: sw.userId, spendable: true },
  })
  const balanceSats = spendable.reduce((sum, out) => sum + (out.satoshis || 0), 0)

  return {
    identityKey: sw.identityKey,
    chain: sw.chain,
    dbPath: sw.dbPath,
    balanceSats,
    spendableUtxos: spendable.length,
    desiredUtxos: sw.desiredUtxos,
    minUtxoValue: sw.minUtxoValue,
  }
}
