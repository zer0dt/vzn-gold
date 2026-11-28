import { NextResponse } from 'next/server'
import {
  AUTH_COOKIE_NAME,
  createSessionToken,
  getSessionUser,
  sessionCookieOptions,
} from '@/app/lib/auth/session'
import { resolveSessionDisplayProfile } from '@/app/lib/auth/session-profile'

export async function GET() {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await resolveSessionDisplayProfile({
      ownerAddress: session.ownerAddress,
      bapId: session.bapId,
      paymentAddress: session.paymentAddress,
    })
    return NextResponse.json(body, { status: 200 })
  } catch (error) {
    return NextResponse.json(
      {
        error: 'Failed to fetch profile',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      { status: 500 }
    )
  }
}

/**
 * Updates session fields only. Name and avatar stay whatever 1Sat has published;
 * they are not stored in a local row anymore.
 */
export async function PATCH(request: Request) {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let payment_address: string | null | undefined
  let bap_id: string | null | undefined

  try {
    const body = await request.json()
    payment_address = body.payment_address
    bap_id = body.bap_id

    if (
      payment_address !== undefined &&
      payment_address !== null &&
      (typeof payment_address !== 'string' || !payment_address.trim())
    ) {
      return NextResponse.json(
        { error: 'Invalid payment_address provided' },
        { status: 400 }
      )
    }
    if (bap_id !== undefined && bap_id !== null) {
      if (typeof bap_id !== 'string' || !bap_id.trim()) {
        return NextResponse.json({ error: 'Invalid bap_id' }, { status: 400 })
      }
      bap_id = bap_id.trim()
    }
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  if (
    typeof bap_id === 'string' &&
    session.bapId &&
    session.bapId !== bap_id
  ) {
    return NextResponse.json(
      { error: 'bap_id is already set and cannot be changed' },
      { status: 403 }
    )
  }

  const nextPayment =
    payment_address !== undefined
      ? payment_address
      : session.paymentAddress
  const nextBapId = typeof bap_id === 'string' ? bap_id : session.bapId

  const user = {
    id: session.ownerAddress,
    ownerAddress: session.ownerAddress,
    identityPublicKey: session.identityPublicKey,
    bapId: nextBapId,
    paymentAddress: nextPayment,
  }

  const profile = await resolveSessionDisplayProfile({
    ownerAddress: user.ownerAddress,
    bapId: user.bapId,
    paymentAddress: user.paymentAddress,
  })

  const response = NextResponse.json(
    { message: 'Profile updated successfully', profile },
    { status: 200 }
  )
  response.cookies.set(
    AUTH_COOKIE_NAME,
    createSessionToken(user),
    sessionCookieOptions()
  )
  return response
}
