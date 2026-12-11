/**
 * BAP root key (matches @1sat/actions: protocolID=[1,"sigma"], keyID=identity-{N}).
 * identity-0 = BAP ID source + owner address. Day-to-day AIP/login signing uses
 * resolveBapSigningKeyId() → identity-{N} after publish, with identity-0 fallback.
 */
export const BRC100_BAP_PROTOCOL_ID: [1, string] = [1, 'sigma']
export const BRC100_BAP_KEY_ID = 'identity-0'

/**
 * BRC-43 protocol/keyID for proving control of the wallet's master identityKey
 * during /api/auth/verify via counterparty: "anyone". Security level 0 requires
 * no extra protocol permission prompt.
 */
export const BRC100_AUTH_PROTOCOL_ID: [0, string] = [0, 'vzn auth']
export const BRC100_AUTH_KEY_ID = 'login'

/** Per-tab runtime mode (also mirrored to localStorage for tab-reopen restore). */
export const WALLET_MODE_STORAGE_KEY = 'walletMode'
/** Survives tab close — remembers BRC-100 wallet preference. */
export const WALLET_MODE_LOCAL_STORAGE_KEY = 'vznWalletMode'
export const BRC100_IDENTITY_PUBKEY_KEY = 'brc100IdentityPublicKey'

export type WalletMode = 'brc100'

/** Upper bound for LockLikeMint unlock script size (preimage + args). Used for fee estimation. */
export const LOCK_LIKE_MINT_UNLOCK_SCRIPT_LENGTH = 4096

/**
 * Mint funding key held by the BRC-100 wallet but spent by this app.
 *
 * The mint contract hashes its own single P2PKH change output, while
 * wallet-toolbox decides change output count from its basket state
 * (`targetNetCount = numberOfDesiredUTXOs - availableChangeCount`) and often
 * emits several. So the app can't let `createAction` fund the mint directly.
 * Instead it tops up this derived address, then builds and funds the mint tx
 * itself, signing the funding inputs through `createSignature`.
 */
export const BRC100_FUNDING_PROTOCOL_ID: [2, string] = [2, 'vzn mint funding']
export const BRC100_FUNDING_KEY_ID = 'mint funding 1'
/** Basket the top-up / mint-change outputs are tagged into. */
export const BRC100_FUNDING_BASKET = 'vzn mint funding'
/** Basket for lockup outputs from successful LockLikeMints (unlock later). */
export const BRC100_LOCKS_BASKET = 'vzn locks'
/**
 * HandCash Collect reads fungible tips from this basket. The mint reward is a
 * 1-sat `application/bsv-20` transfer; inserting it here is what paints VZN
 * under Collectables.
 */
export const BRC100_TOKENS_BASKET = 'bsv21'

/**
 * wallet-toolbox special-op basket: listOutputs returns no UTXOs and puts the
 * spendable satoshi sum in `totalOutputs` (default-basket change pool).
 * @see https://bsv-blockchain.github.io/wallet-toolbox-examples/
 */
export const BRC100_SPEC_OP_WALLET_BALANCE =
  '893b7646de0e1c9f741bd6e9169b76a8847ae34adef7bef1e6a285371206d2e8'

/**
 * Basket that holds createAction funding / change in wallet-toolbox wallets.
 * Secondary baskets kept as fallbacks for non-toolbox substrates.
 */
export const BRC100_CHANGE_BASKET = 'default'
export const BRC100_BALANCE_BASKETS = [
  BRC100_CHANGE_BASKET,
  'change',
  'main',
  'payments',
] as const
