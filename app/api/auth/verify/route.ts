import { NextResponse } from 'next/server'
import { BSM, PublicKey, Signature, Utils } from '@bsv/sdk'
import {
  assertValidChallenge,
  challengeMessage,
} from '@/app/lib/auth/challenge'
import {
  AUTH_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
} from '@/app/lib/auth/session'
import { getOrCreateProfileByOwnerAddress } from '@/app/lib/ensure-profile'
import { createServiceRoleClient } from '@/utils/supabase/server'

type VerifyBody = {
  challenge?: unknown
  publicKey?: unknown
  signature?: unknown
  /** Stable identity-0 address; preferred over signing-key address for profiles. */
  ownerAddress?: unknown
  paymentAddress?: unknown
  identityPublicKey?: unknown
  bapId?: unknown
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as VerifyBody
    const challenge = typeof body.challenge === 'string' ? body.challenge : ''
    const publicKeyHex =
      typeof body.publicKey === 'string' ? body.publicKey.trim() : ''
    const signatureB64 =
      typeof body.signature === 'string' ? body.signature.trim() : ''
    const paymentAddress =
      typeof body.paymentAddress === 'string' ? body.paymentAddress.trim() : null
    const identityPublicKey =
      typeof body.identityPublicKey === 'string'
        ? body.identityPublicKey.trim()
        : null
    const bapId =
      typeof body.bapId === 'string' && body.bapId.trim()
        ? body.bapId.trim()
        : null
    const ownerAddressOverride =
      typeof body.ownerAddress === 'string' && body.ownerAddress.trim()
        ? body.ownerAddress.trim()
        : null

    if (!challenge || !publicKeyHex || !signatureB64) {
      return NextResponse.json(
        { error: 'challenge, publicKey, and signature are required' },
        { status: 400 }
      )
    }

    assertValidChallenge(challenge)

    const message = Utils.toArray(challengeMessage(challenge), 'utf8')
    const publicKey = PublicKey.fromString(publicKeyHex)
    const signature = Signature.fromCompact(signatureB64, 'base64')
    const valid = BSM.verify(message, signature, publicKey)
    if (!valid) {
      return NextResponse.json(
        { error: 'Invalid wallet signature' },
        { status: 401 }
      )
    }

    // Prefer explicit identity-0 owner when client sends it; otherwise fall
    // back to the signing key address (pre-publish wallets use identity-0).
    const ownerAddress = ownerAddressOverride || publicKey.toAddress()
    const supabase = createServiceRoleClient()
    const profile = await getOrCreateProfileByOwnerAddress(supabase, {
      ownerAddress,
      paymentAddress,
      identityPublicKey,
      bapId,
    })

    const user = {
      id: profile.user_id,
      ownerAddress,
      identityPublicKey,
      bapId: profile.bap_id ?? bapId,
    }

    const token = createSessionToken(user)
    const response = NextResponse.json({
      user,
      profile: {
        username: profile.username ?? null,
        avatar_url: profile.avatar_url ?? null,
        owner_address: profile.owner_address ?? ownerAddress,
        payment_address: profile.payment_address ?? paymentAddress,
        bap_id: profile.bap_id ?? bapId,
      },
    })
    response.cookies.set(AUTH_COOKIE_NAME, token, sessionCookieOptions())
    return response
  } catch (error) {
    console.error('[auth/verify]', error)
    const message =
      error instanceof Error ? error.message : 'Wallet login failed'
    const status =
      message.includes('Challenge') || message.includes('challenge')
        ? 400
        : 500
    return NextResponse.json({ error: message }, { status })
  }
}
