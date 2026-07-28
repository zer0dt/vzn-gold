# VZN.gold

`VZN.gold` is a social platform built on the `LockLikeMintBSV21Parallel` smart contract (`LLM-21`).

See `src/contracts/LockLikeMintBSV21Parallel.ts`.

In this system, a like is not only social metadata. A user [locks satoshis](https://github.com/shruggr/lockup/blob/main/src/contracts/lockup.ts), includes [a like](https://bitcoinschema.org/docs/schemas/social-actions#like) in the transaction, and receives a [token mint](https://docs.1satordinals.com/fungible-tokens/bsv-21) when the contract rules pass. The contract enforces the lock-like-mint rules. The wallet flow, transaction assembly, and app code support that contract.

The repository is open source. Anyone can inspect the contract use, the transaction assembly, and the auth and data code.

The contract is a [BSV-21](https://docs.1satordinals.com/fungible-tokens/bsv-21) token minter with lock-like-mint rules:

- a user locks satoshis for a fixed number of blocks
- the transaction includes a MAP "like" output that references a post
- if the lock qualifies, the contract mints a fixed token reward
- the mint is capped by the remaining on-chain supply

## Feed: `NEW` And `TOP`

The main feed in `app/components/Feed.tsx` has two modes.

### `NEW`

`NEW` is the chronological feed.

It shows fresh activity:

- it shows the latest posts first
- it listens for realtime post, like, and reply updates
- it can show a "new posts" indicator when activity arrives on another tab
- a second click on `NEW` can refresh the feed and return to the top

`NEW` answers: what is happening right now?

### `TOP`

`TOP` is the ranked feed.

It ranks posts by economic commitment, not only by time:

- posts arrive through the ranked feed path, not the chronological path
- ranking depends on lock activity, so likes with locked sats change rank
- it supports time windows: day, week, month, year, and all time
- when new likes arrive, the ranked feed is invalidated and recomputed

`TOP` answers: what content attracts the strongest lock-backed commitment?

## Trade Page

The `/trade` page is the in-app market view for the current `LLM-21` token lineage. On `VZN.gold`, that token is `$VZN`.

It does the following:

- shows a `$VZN` price chart from recent sales history
- shows the user `$VZN` balance when a wallet is unlocked
- shows marketplace listings for the token tied to `NEXT_PUBLIC_LLM21_ORIGIN_ID`
- lets users list tokens, buy listed tokens, and cancel their own listings
- separates marketplace data into `Listed`, `Sales`, and `My Orders`

`/trade` shows the token as a market, not only as a mint reward.

## Leaderboard Page

The `/leaderboard` page ranks lockers on the platform.

It does the following:

- fetches profiles with active, unspent locks
- ranks users by total active locked sats
- shows active lock count per profile
- shows total value locked at the top of the page
- converts locked sats into a USD view with the current BSV exchange rate

`/leaderboard` shows lock commitment as a scoreboard.

## Contract Overview

`LockLikeMintBSV21Parallel` is the parallel variant of the original lock-like-mint contract. It keeps the same economic rules. It changes how remaining supply moves forward so multiple mints can run at once. Mints do not wait on a single contract UTXO.

The contract tracks and enforces:

- remaining token `supply` for the branch being spent
- minimum satoshis required to qualify for a mint (`sats`)
- required lock duration in blocks (`blocks`)
- reward limit per qualifying mint (`lim`)
- `splitThreshold`: when remaining supply after a mint is at or above this value, the contract splits into two successor minter branches
- a required service fee output (`feeOutput`)
- a starting block height (`startHeight` in the constructor), which sets the initial `lastHeight` and enforces that `nLockTime` never decreases across mints

At a high level, the contract means:

- it is a BSV-21 token minter
- a user must lock at least `sats` satoshis for `blocks` blocks
- the transaction must include a MAP like output
- outputs are enforced on-chain as successor state, lockup, like, reward, fee, and change

## How Parallel Minting Works

The original `LockLikeMintBSV21` design kept one live minter UTXO at a time. Every mint had to spend that exact UTXO, update it, and create one successor state output. Under load, that creates contention. Two users who like at the same time race for the same outpoint.

`LockLikeMintBSV21Parallel` turns the mint lineage into a binary tree:

- each mint spends one live minter/token UTXO from a branch
- after minting the reward, the contract creates up to two successor minter UTXOs with the remaining supply
- if `remainingSupply >= splitThreshold`, supply is split with `firstBranchSupply = ceil(remainingSupply / 2)` and the rest goes to the second branch
- if remaining supply is below `splitThreshold`, only one successor branch is created

Many unspent minter branches can exist at once. All branches share the same token origin ID. Different users can mint from different branches at the same time.

Properties that do not change:

- total minted supply is still capped by the token original `max`
- each branch only mints from its own `supply` field
- lock, like, reward, and fee rules match the non-parallel contract

## How The Mint Works

At mint time, the contract verifies:

- `nLockTime` is not going backwards (checked against the branch `lastHeight`)
- `sequence < 0xffffffff`
- the lock amount meets the minimum threshold
- the output hash matches the exact required structure

The mint logic is:

- the transaction must use a valid `nLockTime` and `sequence`
- the user must lock at least the required sat amount
- the lock output holds those sats until `nLockTime + blocks`
- the transaction must include the MAP like output for the target post
- if those conditions pass, the contract mints up to `lim` tokens from the spent branch, capped by that branch remaining `supply`
- if supply remains, the contract creates one or two successor minter outputs for later mints

The contract, not only the frontend, decides whether a lock-like qualifies for a mint and how remaining supply splits.

## Transaction Structure

The mint transaction has a fixed structure. The contract checks the output order.

For a successful parallel mint, outputs are built in this order:

1. First successor state/minter output, if supply remains on branch A
2. Second successor state/minter output, if supply remains on branch B
3. Lockup output containing the user block-locked satoshis
4. Zero-sat `OP_FALSE OP_RETURN` MAP like output
5. Reward token transfer output to the user
6. Required fee/service output
7. Change output

That order appears in both places:

- on-chain in `LockLikeMintBSV21Parallel.mint(...)`
- off-chain in `LockLikeMintBSV21Parallel.buildTxForMint(...)`

On parallel mint transactions, the lock output index depends on successor branch count. When both branches are created, the lock is at vout `2`. When only one successor branch remains, the lock moves to vout `1`.

The MAP like output carries:

- the app name
- the `type=like` metadata
- the target post transaction ID

That output shape is intentional. The like follows the Bitcoin Schema social-action convention. The payload names the app, sets `type=like`, and points at the liked transaction.

The lock/mint transaction also publishes a recognizable social action. That is why the like output is a zero-sat `OP_FALSE OP_RETURN` MAP record in that exact position and format.

Reference: [Bitcoin Schema Social Actions](https://bitcoinschema.org/docs/schemas/social-actions).

The transaction encodes both economic behavior and social context.

## Where The App Uses The Contract

The main contract path is in `app/components/Post/lockActions.ts`.

That flow does the following:

- loads the `LockLikeMintBSV21Parallel` artifact
- reads `NEXT_PUBLIC_LLM21_ORIGIN_ID`
- asks `/api/overlay/minters` for a live minter UTXO from the token minter pool
- reserves that outpoint in browser `sessionStorage` so concurrent mint attempts do not pick the same branch
- reconstructs the selected branch with `LockLikeMintBSV21Parallel.fromUTXO(...)`
- derives the lock destination from the user payment key
- derives the reward destination from the user owner key
- calls `buildTxForMint(...)`
- creates the unlocking script for `mint(...)`
- includes the required app/service fee output enforced by the contract
- adds a wallet funding input and change output to pay for the transaction and fee
- fetches BEEF for the built transaction
- broadcasts through ARC and submits to the BSV21 overlay
- stores the resulting like row in Supabase

The minter picker lives in `app/api/overlay/minters/route.ts`. It queries the overlay for unspent BSV-21 outputs on vout `0` or `1` with ops like `transfer`, `deploy+mint`, or `mint`. It filters to the configured origin ID, excludes outpoints already reserved by the client, and prefers branches with the most remaining supply.

Supabase is not the source of truth for the like. The chain transaction comes first. The database records app state after broadcast succeeds.

## What `NEXT_PUBLIC_LLM21_ORIGIN_ID` Points To

`VZN.gold` is the domain and public app deployment this repository targets. `$VZN` is the first `LLM-21` token that deployment follows. This site points at one on-chain origin as the start of the `$VZN` lineage.

That origin is:

`ada22c904dfeba78459cc0a4a325f74d11cffce10217e1c838c219ea3e3a29e5_0`

The previous origin (`5716981d60affbf3b626ad3b7ac3f1d6c75b537d6db38dd0ccd6098f2dcd78f3_0`) was retired after a redeploy corrected the token `decimals` from 8 to 0.

An `LLM-21` origin is the starting outpoint for the contract and token lineage. Later transactions build on that origin. With the parallel contract, that origin ID still identifies the token. Minting no longer follows a single linear tip. The app asks the overlay for any live unspent minter branch whose BSV-21 metadata matches that origin.

`$VZN` is the primary `LLM-21` token for `VZN.gold`. The repository stays open and reusable. Anyone can fork the code, launch a different `LLM-21` token, point an app at a different origin, and build a lock-like-mint social platform.

`NEXT_PUBLIC_LLM21_ORIGIN_ID` tells this deployment which `LLM-21` lineage to follow. On `VZN.gold`, that means `$VZN`. In a fork, it can point to a different lineage.

The app uses `NEXT_PUBLIC_LLM21_ORIGIN_ID` to:

- locate live minter branches before building a mint
- fetch token metadata and aggregate remaining supply across branches
- query wallet and token UTXOs for the platform asset

## Wallet Security Model

The app uses a two-key wallet model:

- `owner` key: signs posts and receives ownership-oriented outputs
- `payment` key: funds transactions and is the key used for lock and unlock spending

The first-time wallet flow is:

1. The browser generates both private keys locally.
2. The user chooses one password for both keys.
3. Both WIFs are encrypted client-side with BIP38.
4. Only the encrypted strings and derived addresses are saved to the user `profiles` row.
5. The raw WIFs are restored into browser `sessionStorage` for the active session.

`BIP38` encrypts Bitcoin and other cryptocurrency private keys with a passphrase. It makes brute-force attacks more expensive than plain password-wrapped key storage. The encrypted key blobs can stay stored until the user unlocks them locally.

Reference: [BIP-38 specification](https://github.com/bitcoin/bips/blob/master/bip-0038.mediawiki).

The trust boundary is:

- the server stores `owner_key_bip38` and `payment_key_bip38`
- the server does not decrypt wallet keys
- decryption happens in the browser after the user enters the wallet password
- active raw keys exist only in the unlocked browser session

**CRITICAL:** If the user loses the BIP38 password, there is no recovery path in the app. There is no server-side backdoor. The wallet cannot be decrypted again. In that case, the wallet and any assets controlled by those keys are lost.

Today the BIP38 flow uses:

- two encrypted profile fields: `profiles.owner_key_bip38` and `profiles.payment_key_bip38`
- one password that protects both keys
- client-side BIP38 scrypt parameters `N=16384`, `r=8`, `p=8`
- local session restore after decryption so later wallet actions can sign and spend

When the wallet is unlocked, the app writes the active wallet material into browser `sessionStorage`. That includes the current addresses and raw WIFs needed for signing and spending. `sessionStorage` is scoped to the browser session:

- it is available only to the current browser tab or session after unlock
- if that tab or browser session is closed, the unlocked wallet state is gone
- reopening the app after that means the user must unlock the wallet again
- it is used by normal wallet actions, post signing, lock creation, and vault unlocks
- it is not the durable backup of the wallet. The durable copy is the BIP38-encrypted data in the user profile
- logging out clears the active wallet keys from the session

`sessionStorage` is the temporary hot wallet layer for an unlocked session. BIP38 in the profile is the long-lived encrypted storage layer.

BIP38 is the real wallet protection layer. Supabase stores the encrypted blobs. The browser restores usable WIFs only after a successful unlock.

## App Login And Wallet Unlock

These are two separate systems in `VZN.gold`.

**App login is not wallet unlock.**

- app login proves who the user is to `VZN.gold`
- wallet unlock gives the browser access to the user keys for the current session
- a user can be logged in and still have a locked wallet

### App login

Primary app login is standard Supabase email and password:

- sign up uses Supabase Auth
- if email confirmation is enabled, the user completes signup through `/api/auth/callback`
- authenticated pages then rely on Supabase session cookies and normal Supabase session state
- app login grants access to the user account, profile row, and authenticated app routes

### App login passkeys

The app also offers a quick sign-in helper after a successful password login or signup.

That helper:

- creates a WebAuthn credential in the browser
- stores the user email plus an AES-encrypted copy of the Supabase password in browser `localStorage`
- later uses the passkey to recover that stored password
- then calls normal `supabase.auth.signInWithPassword(...)`

The current app-login passkey flow is not true server-side passwordless authentication. It is a local-device shortcut that replays the normal Supabase password login.

### Wallet unlock

Wallet unlock is a separate step from app login:

- the wallet keys remain protected by BIP38 in `profiles.owner_key_bip38` and `profiles.payment_key_bip38`
- entering the wallet password does not log in the user. It decrypts the wallet keys locally in the browser
- once decrypted, the wallet becomes active in `sessionStorage` for signing, posting, lock creation, and vault unlocks
- if the user closes the tab or session, or logs out, the wallet must be unlocked again

Posts and replies are a hybrid case:

- the user unlocked `owner` key signs posts and replies. That proves authorship
- the server-side `APP_PAYMENT_KEY` pays to broadcast those post and reply transactions because they are cheap enough for the app to subsidize
- a user still needs an unlocked wallet to post or reply even when the app covers transaction payment

### Wallet unlock passkeys

Wallet passkeys are separate from app login:

- the wallet passkey stores only the wallet BIP38 password locally on the device
- that stored password is encrypted locally before it is saved
- the passkey layer protects an encrypted wallet-unlock secret, not raw private keys
- later the passkey retrieves that stored password
- the browser then fetches `owner_key_bip38` and `payment_key_bip38` from the profile and decrypts them locally

Wallet passkeys do not replace BIP38. They are a convenience layer for unlocking the BIP38-protected wallet without typing the password each time on the same device.

## Lock Storage And Vault

### On-chain lock

The real lock is on-chain:

- a successful `LLM-21` mint transaction creates a block-locked satoshi output
- on `LockLikeMintBSV21Parallel` mints, the lock output sits after the successor minter output(s)
- with two branches the lock is at vout `2`. With one branch it is at vout `1`
- that output enforces the lock duration until it becomes spendable
- vault unlock currently spends vout `2` via `LOCK_LIKE_MINT_LOCK_VOUT` in `app/lib/unlockCoins.ts`
- that matches the common two-branch mint shape

### Supabase mirror

Supabase stores an app-level mirror row in `likes` after the mint broadcasts successfully.

The important `likes` fields are:

- `txid`: the mint transaction id
- `post_txid`: which post was liked
- `user_id`: who created the lock
- `sats_amount`: how many sats were locked
- `blocks_locked`: app-recorded lock duration
- `block_height`: block height at mint time
- `unlock_height`: app-recorded height when the lock should become spendable
- `is_spent`: whether the lock output has been marked spent by the app
- `spent_txid`: the unlock transaction id once spent

`likes` is an index and cache for app UX. It is not the actual lock.

### Vault unlock flow

The vault reads lock rows from `/api/likes` and separates them into:

- `active`: still locked
- `unlockable`: eligible to be unlocked

When the user clicks `Unlock All`, the app:

1. Reads the active payment key and address from browser `sessionStorage`.
2. Collects the unlockable `likes.txid` values.
3. Builds a batch unlock transaction that spends the locked outputs.
4. Broadcasts that transaction.
5. PATCHes each corresponding `likes` row to set `spent_txid` and spent status.

An already-unlocked wallet is required in the vault. The unlock action spends locked outputs with the wallet payment key.

The model is:

- blockchain = source of truth for lock state
- Supabase `likes` = app mirror used for feed, vault, and query performance

## Wallet And Lock Flow

### App Login Flow

```mermaid
flowchart TD
  user[User] --> login[LoginToVZNgold]
  login --> supabase[SupabaseAuth]
  supabase --> profile[profilesRow]
  login --> appPasskey[AppLoginPasskeyOptional]
  appPasskey --> supabase
  profile --> walletScreen[WalletPage]
```

### Wallet Unlock And Vault Flow

```mermaid
flowchart TD
  profile[profilesRow] --> bip38Keys[BIP38EncryptedWalletKeys]
  user[User] --> unlock[UnlockWalletWithPasswordOrWalletPasskey]
  bip38Keys --> unlock
  unlock --> session[sessionStorageUnlockedWallet]
  session --> post[PostAndLikeActions]
  post --> mint[LockLikeMintParallelTransaction]
  mint --> overlay[OverlayMinterPool]
  mint --> chain[OnChainLockedOutput]
  mint --> likes[likesTableMirror]
  session --> vault[VaultUnlockAll]
  likes --> vault
  chain --> vault
```

## Infrastructure

### Web app

- Next.js App Router provides the UI and route handlers
- React 19 powers the client interaction layer
- Tailwind handles the styling

### Supabase

- Supabase Auth handles email and password login and session state
- Supabase stores profiles, posts, replies, likes, and cache-related app data
- profile rows also hold wallet-linked metadata such as addresses and BIP38-encrypted keys

### On-chain services

- `/api/arc-broadcast` submits BEEF transactions using `ARC_API_KEY`
- `/api/overlay/minters` selects a live `LockLikeMintBSV21Parallel` branch from the BSV21 overlay minter pool
- `/api/overlay/submit` and related overlay routes submit mint transactions back to the overlay after broadcast
- cached BEEF data reconstructs parent transactions for selected minter branches
- token metadata, token UTXOs, and market data are fetched from external BSV services and the overlay
- `/api/sign-and-pay` uses `APP_PAYMENT_KEY` to fund cheap post and reply transactions
- the request must include `aipSignature` and `signerAddress` from the user unlocked `owner` key
- the server does not use app-signed AIP as a substitute

## Database Model

The schema lives in `supabase-schema.sql`.

Main tables:

- `profiles`: user row plus wallet-related metadata such as `owner_address`, `payment_address`, `owner_key_bip38`, and `payment_key_bip38`
- `posts`: feed posts
- `likes`: app-level record of successful lock-like transactions and vault state, but not the on-chain source of truth for the lock itself
- `replies`: replies to posts
- `tx_cache`: cached raw transactions and merkle proof data

Important: the checked-in schema does not include RLS policies. That may be acceptable for local testing. Review it before you treat this as hardened production infrastructure.

## Bootstrap Locally

### 1. Install dependencies

```bash
npm install
```

### 2. Create a Supabase project

Create a Supabase project and collect:

- project URL
- anon key
- service role key

### 3. Apply the schema

Run `supabase-schema.sql` in the Supabase SQL editor.

### 4. Enable auth

In Supabase Authentication settings:

1. Enable Email auth.

This repository currently uses Supabase email and password auth. If you enable email confirmation in Supabase, signup completes through `/api/auth/callback`.

**Forgot-password and reset-password flows are still not implemented in the app.**

### 5. Create `.env.local`

Copy the committed env template and set your values:

```bash
cp .env.example .env.local
```

Edit `.env.local`. Set your Supabase URL and keys and your ARC API key. If you run your own token, set your own `NEXT_PUBLIC_LLM21_ORIGIN_ID`. The value in `.env.example` is the `$VZN` origin. See [Environment Variables](#environment-variables) below for descriptions.

### 6. Start the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Environment Variables

### Contract-critical

- `NEXT_PUBLIC_LLM21_ORIGIN_ID`: origin ID for the LLM-21 contract lineage the repository follows
- `NEXT_PUBLIC_APP_NAME`: app name written into the MAP like metadata
- `ARC_API_KEY`: used to broadcast BEEF transactions
- `OVERLAY_URL`: base URL for the BSV21 overlay service used to find live minter branches and submit mint events

### Wallet / server transaction support

- `APP_PAYMENT_KEY`: server-side WIF for `/api/sign-and-pay` post and reply funding
  - client must send `aipSignature` and `signerAddress` from the unlocked `owner` key

### App infrastructure

- `NEXT_PUBLIC_SUPABASE_URL`: Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: public key for client and server auth helpers
- `SUPABASE_SERVICE_ROLE_KEY`: server-only key for privileged Supabase operations

## Security Caveats

- Losing the BIP38 password means the encrypted wallet cannot be decrypted.
- Raw private keys are intended to exist only in the active browser session after unlock.
- Current passkeys are local-device helpers, not a full server-side passwordless WebAuthn system.
- On-chain unlock success and Supabase mirror updates can temporarily diverge if the transaction broadcasts but a later DB update fails.

## Mental Model

If you need a quick model of this repository:

1. `LockLikeMintBSV21Parallel` defines the economic and transactional rules, including how remaining supply splits into concurrent minter branches.
2. The frontend gathers user intent and wallet material to build compliant transactions against one live branch from the overlay minter pool.
3. BEEF and ARC help the app prove and broadcast those transactions. The overlay indexes live branches and mint events.
4. Supabase stores user, session, and app state around the contract interactions.

## Notes

- Copy `.env.example` to `.env.local` and fill in the required values. See [Environment Variables](#environment-variables) for descriptions.
- The Supabase schema assumes Supabase-managed `auth.users` already exists.
- If lock or mint actions fail, the most common causes are a missing `NEXT_PUBLIC_LLM21_ORIGIN_ID`, missing `ARC_API_KEY`, missing `OVERLAY_URL` or overlay connectivity, or missing `APP_PAYMENT_KEY`.
