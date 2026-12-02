'use client'

import { OP, PublicKey, Script, Utils } from '@bsv/sdk'
import { fetchIndexedBapIdentity } from '@/app/lib/bap/identity'
import { resolveBapMediaUrl } from '@/app/lib/bap/media'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'

export type BapProfileImageUpload = {
  dataBase64: string
  mediaType: string
}

export type UpdateBapProfileInput = {
  name?: string
  description?: string
  /** Existing or manual avatar reference (`1sat://`, `b://`, or `https://`). Pass `null` to clear. */
  image?: string | null
  /** Existing or manual cover reference (`1sat://`, `b://`, or `https://`). Pass `null` to clear. */
  header?: string | null
  /** New avatar file to inscribe on-chain (overrides `image`). */
  avatarUpload?: BapProfileImageUpload | null
  /** New cover file to inscribe on-chain (overrides `header`). */
  coverUpload?: BapProfileImageUpload | null
  /** Optional progress callback for UI status updates. */
  onStatus?: (message: string) => void
}

export type UpdateBapProfileResult = {
  txid: string
  bapId: string
  profile: Record<string, unknown>
  username: string | null
  description: string | null
  avatar_url: string | null
  cover_url: string | null
}

const MAX_KEY_ROTATION_SCAN = 16

/**
 * Find the wallet's `identity-{N}` key that matches an on-chain `currentAddress`.
 * Used when an identity was published from an external wallet (e.g. HandCash Desktop)
 * that doesn't store a `type:id` output in the local `bap` basket.
 */
async function findMatchingIdentityKeyId(
  wallet: ReturnType<typeof getBrc100WalletClient>,
  protocolID: [0 | 1 | 2, string],
  keyPrefix: string,
  targetAddress: string
): Promise<string | null> {
  const normalizedTarget = targetAddress.trim()
  if (!normalizedTarget) return null

  for (let index = 0; index <= MAX_KEY_ROTATION_SCAN; index++) {
    const keyID = `${keyPrefix}-${index}`
    try {
      const { publicKey } = await wallet.getPublicKey({
        protocolID,
        keyID,
        counterparty: 'self',
        forSelf: true,
      })
      const derivedAddress = PublicKey.fromString(publicKey).toAddress()
      if (derivedAddress === normalizedTarget) {
        return keyID
      }
    } catch {
      return null
    }
  }
  return null
}

function applyOptionalStringField(
  target: Record<string, unknown>,
  key: string,
  value: string | null | undefined
): void {
  if (value === undefined) return
  const trimmed = value?.trim() ?? ''
  if (trimmed) {
    target[key] = trimmed
  } else {
    delete target[key]
  }
}

/**
 * Publish an updated BAP ALIAS profile via `@1sat/actions` on the connected BRC-100 wallet.
 *
 * - Optionally inscribes new avatar/cover images via `@1sat/actions` `inscribe` (`1sat://<txid>.0`).
 * - Merges edits into the existing on-chain Schema.org Person JSON so untouched fields are preserved.
 * - Handles both standard 1Sat wallets (via `updateProfile`) and wallets whose published BAP ID
 *   is on-chain but absent from the local `bap` basket (e.g. HandCash Desktop).
 */
export async function updateOwnBapProfile(
  input: UpdateBapProfileInput
): Promise<UpdateBapProfileResult> {
  const wallet = getBrc100WalletClient()
  input.onStatus?.('Connecting to wallet…')
  await wallet.connectToSubstrate()
  await wallet.waitForAuthentication({})

  // Lazy-load @1sat/actions so SSR does not pull @1sat/wallet/fflate.
  const [
    {
      BAP_BASKET,
      BAP_BITCOM_ADDRESS,
      BAP_KEY_ID,
      BAP_PROTOCOL_ID,
      applyBapAip,
      computeBapId,
      executeTrackedAction,
      getProfile,
      inscribe,
      resolveBapId,
      updateProfile,
    },
    { getOneSatCtx },
  ] = await Promise.all([
    import('@1sat/actions'),
    import('@/app/lib/brc100/onesat-context'),
  ])

  const ctx = getOneSatCtx()
  const bapId = await computeBapId(ctx)

  input.onStatus?.('Loading current profile…')
  const indexed = await fetchIndexedBapIdentity(bapId)
  let existingProfile: Record<string, unknown> =
    indexed?.identity && typeof indexed.identity === 'object'
      ? { ...indexed.identity }
      : {}

  if (Object.keys(existingProfile).length === 0) {
    try {
      const localProfile = await getProfile.execute(ctx, {})
      if (!localProfile.error && localProfile.profile) {
        existingProfile = { ...localProfile.profile }
      }
    } catch {
      // No local alias yet — start from a fresh Person object.
    }
  }

  let nextImage = input.image
  if (input.avatarUpload) {
    input.onStatus?.('Inscribing avatar image…')
    const res = await inscribe.execute(ctx, {
      base64Content: input.avatarUpload.dataBase64,
      contentType: input.avatarUpload.mediaType,
    })
    if (res.error || !res.txid) {
      throw new Error(res.error || 'Failed to inscribe avatar image')
    }
    nextImage = `1sat://${res.txid}.0`
  }

  let nextHeader = input.header
  if (input.coverUpload) {
    input.onStatus?.('Inscribing cover image…')
    const res = await inscribe.execute(ctx, {
      base64Content: input.coverUpload.dataBase64,
      contentType: input.coverUpload.mediaType,
    })
    if (res.error || !res.txid) {
      throw new Error(res.error || 'Failed to inscribe cover image')
    }
    nextHeader = `1sat://${res.txid}.0`
  }

  const merged: Record<string, unknown> = {
    ...existingProfile,
    '@type':
      typeof existingProfile['@type'] === 'string' && existingProfile['@type']
        ? existingProfile['@type']
        : 'Person',
  }

  applyOptionalStringField(merged, 'name', input.name)
  applyOptionalStringField(merged, 'description', input.description)
  applyOptionalStringField(merged, 'image', nextImage)
  applyOptionalStringField(merged, 'header', nextHeader)

  input.onStatus?.('Signing & publishing BAP profile…')

  const basketId = await resolveBapId(ctx).catch(() => null)
  let txid: string | undefined
  let txBytes: number[] | undefined

  if (!basketId && indexed?.idKey && indexed.currentAddress) {
    // Identity is already published on-chain (e.g. via HandCash Desktop) without a
    // local `bap` basket `type:id` output. Sign only the ALIAS with the active key.
    const matchedKeyId = await findMatchingIdentityKeyId(
      wallet,
      BAP_PROTOCOL_ID,
      BAP_KEY_ID,
      indexed.currentAddress
    )

    if (matchedKeyId) {
      const aliasScript = new Script()
      aliasScript.writeOpCode(OP.OP_FALSE)
      aliasScript.writeOpCode(OP.OP_RETURN)
      aliasScript.writeBin(Utils.toArray(BAP_BITCOM_ADDRESS))
      aliasScript.writeBin(Utils.toArray('ALIAS'))
      aliasScript.writeBin(Utils.toArray(bapId))
      aliasScript.writeBin(Utils.toArray(JSON.stringify(merged)))

      const signedAliasScript = await applyBapAip(ctx, aliasScript, matchedKeyId)
      const existingAliases = await ctx.wallet
        .listOutputs({
          basket: BAP_BASKET,
          tags: ['type:alias'],
          limit: 100,
        })
        .catch(() => ({ outputs: [] }))

      const actionResult = await executeTrackedAction(ctx.wallet, {
        description: 'BAP alias update',
        outputs: [
          {
            lockingScript: signedAliasScript.toHex(),
            satoshis: 0,
            outputDescription: 'BAP ALIAS',
            basket: BAP_BASKET,
            tags: ['type:alias', `bapId:${bapId}`, `publishedAt:${Date.now()}`],
          },
        ],
        options: {
          acceptDelayedBroadcast: false,
          randomizeOutputs: false,
        },
      })

      if (!actionResult.txid) {
        throw new Error('Wallet did not return a transaction ID for BAP alias update')
      }
      txid = actionResult.txid
      txBytes = actionResult.tx

      for (const old of existingAliases.outputs) {
        try {
          await ctx.wallet.relinquishOutput({
            basket: BAP_BASKET,
            output: old.outpoint,
          })
        } catch {
          // Best-effort cleanup of stale alias entries
        }
      }
    }
  }

  if (!txid) {
    const res = await updateProfile.execute(ctx, { profile: merged })
    if (res.error || !res.txid) {
      throw new Error(res.error || 'Failed to publish BAP profile update')
    }
    txid = res.txid
    txBytes = res.tx
  }

  // Submit BEEF directly to `tm_bap` and expire the server cache so a hard refresh sees it right away.
  input.onStatus?.('Syncing with BAP overlay…')
  try {
    await fetch('/api/bap/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ bapId, tx: txBytes }),
    })
  } catch (err) {
    console.warn('[bap] direct overlay submit/revalidate skipped:', err)
  }

  const username =
    typeof merged.name === 'string' && merged.name.trim()
      ? merged.name.trim()
      : null
  const description =
    typeof merged.description === 'string' && merged.description.trim()
      ? merged.description.trim()
      : null
  const avatar_url = resolveBapMediaUrl(
    typeof merged.image === 'string' ? merged.image : null
  )
  const cover_url = resolveBapMediaUrl(
    typeof merged.header === 'string' ? merged.header : null
  )

  return {
    txid,
    bapId,
    profile: merged,
    username,
    description,
    avatar_url,
    cover_url,
  }
}
