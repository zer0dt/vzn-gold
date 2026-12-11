import { NextResponse } from 'next/server'
import {
  AUTH_COOKIE_NAME,
  createSessionToken,
  sessionCookieOptions,
} from '@/app/lib/auth/session'
import { resolveSessionDisplayProfile } from '@/app/lib/auth/session-profile'
import {
  AuthVerifyError,
  verifyLoginProof,
  type VerifyLoginBody,
} from '@/app/lib/auth/verify-login'

export async function POST(request: Request) {
  try {
    let body: VerifyLoginBody
    try {
      body = (await request.json()) as VerifyLoginBody
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON request body' },
        { status: 400 }
      )
    }

    const verified = await verifyLoginProof(body)
    const display = await resolveSessionDisplayProfile({
      ownerAddress: verified.ownerAddress,
      bapId: verified.bapId,
      paymentAddress: verified.paymentAddress,
    })

    const user = {
      id: verified.ownerAddress,
      ownerAddress: verified.ownerAddress,
      identityPublicKey: verified.identityPublicKey,
      bapId: verified.bapId ?? display.bap_id,
      paymentAddress: verified.paymentAddress,
    }

    const token = createSessionToken(user)
    const response = NextResponse.json({
      user,
      profile: display,
    })
    response.cookies.set(AUTH_COOKIE_NAME, token, sessionCookieOptions())
    return response
  } catch (error) {
    if (error instanceof AuthVerifyError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      )
    }
    console.error('[auth/verify]', error)
    const message =
      error instanceof Error ? error.message : 'Wallet login failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
