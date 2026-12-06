# VZN.gold

**VZN.gold** is an open-source, on-chain social platform on Bitcoin SV built around the **`LockLikeMint1ColorParallel`** smart contract (`src/contracts/LockLikeMint1ColorParallel.ts`).

On VZN.gold, a "like" is not a free database increment—it is an economic commitment enforced by Bitcoin Script. When you lock-like a post, a single atomic transaction time-locks your satoshis for a fixed number of blocks, publishes a BSocial `MAP` like referencing the post, pays a flat BSV reward directly to the post's creator, and mints **1Color (BRC-162)** `$VZN` tokens back to your wallet. When the lock height matures, you unlock and reclaim 100% of your locked satoshis.

---

## How the Smart Contract Works

`LockLikeMint1ColorParallel` replaces legacy JSON BSV-21 inscriptions with **1Color (BRC-162)** binary token prefixes (`<"BSV21"> <36-byte token id> OP_2DROP <amount> OP_0 OP_2DROP <script>`). Every minter UTXO and minted reward carries this prefix, allowing BRC-100 wallets to verify token provenance offline (BRC-176) all the way back to the deploy transaction and its Sigma issuer attestation.

Each qualifying `mint()` transaction enforces an exact on-chain output layout:

1. **Successor minter output(s):** up to two new minter branches carrying the remaining supply.
2. **Lockup output:** canonical `OP_PUSH_TX` time-locked BSV output paying the locker's public key hash after `nLockTime + blocks`.
3. **BSocial `MAP` like output:** `OP_FALSE OP_RETURN` tagging `app`, `type=like`, and `tx=<likedTxid>`.
4. **1Color reward output:** freshly minted `$VZN` tokens paid to the locker.
5. **Platform fee output:** flat BSV fee to the platform address.
6. **Creator fee output:** flat BSV fee paid directly to the post author's address.
7. **Change output:** remaining funding sats returned to the user's basket.

### Parallel Fractal Minting & `refresh()`

A single-UTXO minter bottlenecks under concurrent likes because two users race to spend the same outpoint. `LockLikeMint1ColorParallel` solves this with fractal branching: whenever remaining supply after a mint is at or above `splitThreshold`, the contract splits remaining supply across **two** successor minter UTXOs. Concurrent lockers pick different active branches from the overlay pool without colliding.

The contract also exposes a permissionless `refresh()` method so any keeper can advance an idle branch's `lastHeight` to the current chain tip without minting, closing stale-branch `nLockTime` backdating.

---

## Product Overview

### Feed (`NEW` & `TOP`)
- **`NEW`** streams fresh on-chain posts chronologically with real-time Server-Sent Events (SSE) updates from the overlay.
- **`TOP`** ranks posts by active lock-backed economic commitment rather than engagement algorithms, with time-window filtering and instant cache updates as new lock-likes arrive.

### On-Chain Posts, Media & Replies
Posts and replies are published on-chain as BSocial transactions with **AIP** (Author Identity Protocol) signatures tied to the user's **BAP** identity. Images and media are extracted and served via `/api/media/[outpoint]`, while a server-side BRC-100 wallet path supports smooth posting and reply sponsorship.

### Basket (`/basket` & `/basket/details`)
The Basket is the unified wallet and asset hub:
- **Prepare Mint UTXOs:** split BSV from your BRC-100 wallet into exact-sized, mint-ready funding UTXOs (lock amount + creator fee + platform fee + miner fee buffer, with unused change returned) so lock-likes execute in one click with zero UTXO contention.
- **Still Locked & Unlockable Locks:** inspect active time-locked satoshis with remaining block countdowns, and unlock single or batched matured lockup UTXOs back into your wallet.
- **Creator Rewards:** view BSV fees earned from other users lock-liking your posts and sweep them to your wallet in one transaction.
- **Tokens:** track `$VZN` balances held in your BRC-100 token basket.

### Profiles, Leaderboard & Fractal Tree
- **Profiles (`/profile`, `/bap/[bapId]`):** BAP-backed user profiles showing posts, identity metadata, and lock activity.
- **Leaderboard (`/leaderboard`):** ranks lockers by total active locked satoshis and live USD value.
- **Minter Tree (`/tree`):** interactive D3 visualization of the live fractal minter branch topology.
- **Post / Transaction View (`/tx/[txid]`):** permalink view for any post, its replies, and its active lock-likes.

---

## Wallet, Identity & Overlay Architecture

- **BRC-100 Native:** integrates with BRC-100 desktop wallets (HandCash Desktop / BSV Desktop) for cryptographic challenge-response login (`vzn_session` HMAC cookies), basket-scoped UTXO management (`funding`, `locks`, `bsv21`), transaction signing, and AtomicBEEF internalization.
- **Server-Side BRC-100 Wallet (`app/lib/brc100/server-wallet.ts`):** runs a local `@bsv/wallet-toolbox` wallet backed by SQLite (`.data/server-wallet.sqlite`) to sponsor on-chain BSocial posts and replies via `/api/sign-and-pay`. Configured with `SERVER_WALLET_PRIVATE_KEY`, it maintains a split pool of spendable change UTXOs (`SERVER_WALLET_DESIRED_UTXOS` and `SERVER_WALLET_MIN_UTXO_VALUE`) so concurrent posts broadcast without UTXO contention.
- **Unified `1sat-stack` Overlay:** feeds, lock-likes, creator rewards, minter pools, BAP profiles, and live SSE streams are served through `1sat-stack` (`/1sat/bsv21`, `/1sat/bsocial`, `/1sat/bap`, `/1sat/sse`).
- **Server-Side BEEF Pipeline (`/api/beef-cache`):** prefetches minter and funding parent BEEFs on the server, assembles full AtomicBEEF, submits directly to the `1sat-stack` overlay (`/1sat/bsv21/overlay/submit`), and broadcasts via Bitails / WhatsOnChain—keeping the browser fast and avoiding multi-megabyte client uploads.
- **Overlay Recovery Console (`/sync`):** admin page backed by `POST /api/overlay/minters/catchup` that reconciles `1sat-stack` with the live chain—evicting unmined/conflicted ghost transactions via `1sat-stack`'s `/repair` endpoint, walking the live minter frontier forward to submit any missed spends, and auditing total supply balance. Authenticated end-to-end with `OVERLAY_ADMIN_TOKEN` (matching `overlay.routes.admin_bearer_token` in `1sat-stack`).

---

## Tech Stack

- **Frontend:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS (tactile Liquid Glass light/dark theme), TanStack React Query, Framer Motion, D3.
- **Bitcoin & Contracts:** `scrypt-ts`, `@bsv/sdk`, `@bsv/wallet-toolbox`, `@1sat/actions`, `@1sat/client`, `@1sat/types`.
- **Infrastructure:** `1sat-stack` overlay, Bitails / WhatsOnChain / JungleBus.

---

## Running Locally

```bash
npm install
cp .env.example .env
```

Configure the required variables in `.env`:

- `NEXT_PUBLIC_APP_NAME` — app name written into BSocial `MAP` posts, replies, and likes (e.g. `VZN.gold`)
- `NEXT_PUBLIC_LLM21_ORIGIN_ID` — active 1Color token origin (`<deployTxid>_0`)
- `ONESAT_STACK_URL` — base URL of your `1sat-stack` instance
- `AUTH_SESSION_SECRET` — HMAC secret for session cookies (`openssl rand -hex 32`)
- `SERVER_WALLET_PRIVATE_KEY` — root private key (64-char hex or WIF) for the server-side BRC-100 wallet that sponsors posts and replies
- `SERVER_WALLET_DESIRED_UTXOS` — target number of split change UTXOs kept ready for concurrent posts/replies (default: `5` in dev, `40` in prod)
- `SERVER_WALLET_MIN_UTXO_VALUE` — minimum satoshi value per pooled change UTXO (default: `1000`)
- `SERVER_WALLET_DB_PATH` — optional SQLite path for the server wallet (default: `.data/server-wallet.sqlite`)
- `OVERLAY_ADMIN_TOKEN` — optional shared bearer token for `/sync` and `1sat-stack` overlay repairs (must match `overlay.routes.admin_bearer_token` in `1sat-stack`)

Initialize and fund the server-side BRC-100 wallet using `scripts/server-wallet.ts`:

```bash
# 1. Generate a root key and add SERVER_WALLET_PRIVATE_KEY to .env
npx tsx scripts/server-wallet.ts keygen

# 2. Derive a BRC-29 funding address (prints the follow-up internalize command)
npx tsx scripts/server-wallet.ts fund-address

# 3. After sending BSV to that address, internalize the funding tx into SQLite
npx tsx scripts/server-wallet.ts internalize <txid> <derivationPrefix> <derivationSuffix> [vout]

# 4. Split change into SERVER_WALLET_DESIRED_UTXOS ready UTXOs and verify status
npx tsx scripts/server-wallet.ts split
npx tsx scripts/server-wallet.ts status
```

Then start the dev server:

```bash
npm run dev
```
