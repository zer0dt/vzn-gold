import { NextResponse } from 'next/server'
import { getSessionUser } from '@/app/lib/auth/session'
import { createServiceRoleClient } from '@/utils/supabase/server'

type ProfileResponse = {
  username: string | null
  avatar_url: string | null
  bap_id: string | null
  owner_address: string | null
  payment_address: string | null
  passkey_credential_id: string | null
  owner_key_bip38: string | null
  payment_key_bip38: string | null
}

export async function GET() {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const supabase = createServiceRoleClient()
    const { data: profile, error } = await supabase
      .from('profiles')
      .select(
        'username, avatar_url, bap_id, owner_address, payment_address, passkey_credential_id, owner_key_bip38, payment_key_bip38'
      )
      .eq('user_id', session.id)
      .maybeSingle()

    if (error) {
      throw error
    }

    return NextResponse.json(
      {
        username: profile?.username ?? null,
        avatar_url: profile?.avatar_url ?? null,
        bap_id: profile?.bap_id ?? session.bapId ?? null,
        owner_address: profile?.owner_address ?? session.ownerAddress,
        payment_address: profile?.payment_address ?? null,
        passkey_credential_id: profile?.passkey_credential_id ?? null,
        owner_key_bip38: profile?.owner_key_bip38 ?? null,
        payment_key_bip38: profile?.payment_key_bip38 ?? null,
      } satisfies ProfileResponse,
      { status: 200 }
    )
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

export async function PATCH(request: Request) {
  const session = await getSessionUser()
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  let owner_address: string | null | undefined
  let payment_address: string | null | undefined
  let passkey_credential_id: string | null | undefined
  let owner_key_bip38: string | null | undefined
  let payment_key_bip38: string | null | undefined
  let username: string | null | undefined
  let avatar_url: string | null | undefined
  let bap_id: string | null | undefined

  try {
    const body = await request.json()
    owner_address = body.owner_address
    payment_address = body.payment_address
    passkey_credential_id = body.passkey_credential_id
    owner_key_bip38 = body.owner_key_bip38
    payment_key_bip38 = body.payment_key_bip38
    username = body.username
    avatar_url = body.avatar_url
    bap_id = body.bap_id

    if (
      owner_address !== undefined &&
      owner_address !== null &&
      (typeof owner_address !== 'string' || !owner_address.trim())
    ) {
      return NextResponse.json(
        { error: 'Invalid owner_address provided' },
        { status: 400 }
      )
    }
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
    if (
      passkey_credential_id !== undefined &&
      passkey_credential_id !== null &&
      typeof passkey_credential_id !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Invalid passkey credential ID format' },
        { status: 400 }
      )
    }
    if (
      owner_key_bip38 !== undefined &&
      owner_key_bip38 !== null &&
      typeof owner_key_bip38 !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Invalid owner_key_bip38 format' },
        { status: 400 }
      )
    }
    if (
      payment_key_bip38 !== undefined &&
      payment_key_bip38 !== null &&
      typeof payment_key_bip38 !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Invalid payment_key_bip38 format' },
        { status: 400 }
      )
    }
    if (username !== undefined && username !== null) {
      if (typeof username !== 'string') {
        return NextResponse.json({ error: 'Invalid username' }, { status: 400 })
      }
      const trimmed = username.trim()
      if (trimmed && !/^[a-zA-Z0-9_-]{3,32}$/.test(trimmed)) {
        return NextResponse.json(
          {
            error:
              'Username must be 3–32 characters and use only letters, numbers, _ or -',
          },
          { status: 400 }
        )
      }
      username = trimmed || null
    }
    if (avatar_url !== undefined && avatar_url !== null) {
      if (typeof avatar_url !== 'string' || !avatar_url.trim()) {
        return NextResponse.json(
          { error: 'Invalid avatar_url' },
          { status: 400 }
        )
      }
      const trimmed = avatar_url.trim()
      if (
        !trimmed.startsWith('https://') &&
        !trimmed.startsWith('http://') &&
        !trimmed.startsWith('/')
      ) {
        return NextResponse.json(
          { error: 'avatar_url must be an http(s) URL' },
          { status: 400 }
        )
      }
      avatar_url = trimmed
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

  // Wallet login binds the session to a BAP owner address — do not allow takeover.
  if (
    typeof owner_address === 'string' &&
    owner_address.trim() !== session.ownerAddress
  ) {
    return NextResponse.json(
      { error: 'owner_address must match the logged-in wallet' },
      { status: 403 }
    )
  }

  const supabase = createServiceRoleClient()

  if (typeof bap_id === 'string' && bap_id) {
    const { data: current, error: currentError } = await supabase
      .from('profiles')
      .select('bap_id')
      .eq('user_id', session.id)
      .maybeSingle()

    if (currentError) {
      return NextResponse.json(
        { error: 'Failed to update profile', details: currentError.message },
        { status: 500 }
      )
    }
    if (
      current?.bap_id &&
      current.bap_id !== bap_id
    ) {
      return NextResponse.json(
        { error: 'bap_id is already set and cannot be changed' },
        { status: 403 }
      )
    }

    const { data: takenBap, error: takenBapError } = await supabase
      .from('profiles')
      .select('user_id')
      .eq('bap_id', bap_id)
      .neq('user_id', session.id)
      .maybeSingle()

    if (takenBapError) {
      return NextResponse.json(
        { error: 'Failed to update profile', details: takenBapError.message },
        { status: 500 }
      )
    }
    if (takenBap) {
      return NextResponse.json(
        { error: 'That bap_id is already linked to another profile' },
        { status: 409 }
      )
    }
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  }
  if (owner_address !== undefined) patch.owner_address = owner_address
  if (payment_address !== undefined) patch.payment_address = payment_address
  if (passkey_credential_id !== undefined) {
    patch.passkey_credential_id = passkey_credential_id
  }
  if (owner_key_bip38 !== undefined) patch.owner_key_bip38 = owner_key_bip38
  if (payment_key_bip38 !== undefined) patch.payment_key_bip38 = payment_key_bip38
  if (username !== undefined) patch.username = username
  if (avatar_url !== undefined) patch.avatar_url = avatar_url
  if (bap_id !== undefined) patch.bap_id = bap_id

  if (typeof username === 'string' && username) {
    const { data: taken, error: takenError } = await supabase
      .from('profiles')
      .select('user_id')
      .eq('username', username)
      .neq('user_id', session.id)
      .maybeSingle()

    if (takenError) {
      return NextResponse.json(
        { error: 'Failed to update profile', details: takenError.message },
        { status: 500 }
      )
    }
    if (taken) {
      return NextResponse.json(
        { error: 'That username is already taken' },
        { status: 409 }
      )
    }
  }

  const { data, error: updateError } = await supabase
    .from('profiles')
    .update(patch)
    .eq('user_id', session.id)
    .select(
      'user_id, bap_id, owner_address, payment_address, passkey_credential_id, owner_key_bip38, payment_key_bip38, username, avatar_url'
    )
    .single()

  if (updateError) {
    if (updateError.code === 'PGRST116') {
      return NextResponse.json(
        { error: 'Profile not found for the user, cannot update.' },
        { status: 404 }
      )
    }
    return NextResponse.json(
      { error: 'Failed to update profile', details: updateError.message },
      { status: 500 }
    )
  }

  return NextResponse.json(
    { message: 'Profile updated successfully', profile: data },
    { status: 200 }
  )
}
