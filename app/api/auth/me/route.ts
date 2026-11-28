import { NextResponse } from 'next/server'
import { getSessionUser } from '@/app/lib/auth/session'
import { resolveSessionDisplayProfile } from '@/app/lib/auth/session-profile'

export async function GET() {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ user: null }, { status: 200 })
  }

  const profile = await resolveSessionDisplayProfile({
    ownerAddress: session.ownerAddress,
    bapId: session.bapId,
    paymentAddress: session.paymentAddress,
  })

  return NextResponse.json({
    user: {
      ...session,
      bapId: profile.bap_id ?? session.bapId,
    },
    profile,
  })
}
