import { NextResponse } from 'next/server'
import { getSessionUser } from '@/app/lib/auth/session'
import { createServiceRoleClient } from '@/utils/supabase/server'

export async function GET() {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ user: null }, { status: 200 })
  }

  const supabase = createServiceRoleClient()
  const { data: profile } = await supabase
    .from('profiles')
    .select(
      'user_id, username, avatar_url, bap_id, owner_address, payment_address'
    )
    .eq('user_id', session.id)
    .maybeSingle()

  return NextResponse.json({
    user: session,
    profile: profile ?? null,
  })
}
