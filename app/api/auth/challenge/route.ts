import { NextResponse } from 'next/server'
import { createAuthChallenge } from '@/app/lib/auth/challenge'

export async function GET() {
  try {
    const challenge = createAuthChallenge()
    return NextResponse.json({ challenge })
  } catch (error) {
    console.error('[auth/challenge]', error)
    return NextResponse.json(
      { error: 'Failed to create challenge' },
      { status: 500 }
    )
  }
}
