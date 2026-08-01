import { getSessionUser } from '@/app/lib/auth/session'
import { createClient, createServiceRoleClient } from '@/utils/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url)
    const ownerPublicKey = searchParams.get('owner_public_key')
    
    const supabase = await createClient()

    let query = supabase
      .from('posts')
      .select('*')
      .order('created_at', { ascending: false })

    if (ownerPublicKey) {
      query = query.eq('owner_public_key', ownerPublicKey)
    }

    const { data, error } = await query

    if (error) throw error
    return NextResponse.json(data)
  } catch (error) {
    console.error('Failed to fetch posts:', error)
    return NextResponse.json(
      { error: 'Failed to fetch posts' },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  try {
    const session = await getSessionUser()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { content, txid, has_image } = await request.json()

    if (!txid) {
      return NextResponse.json(
        { error: 'Missing required field: txid' },
        { status: 400 }
      )
    }

    const supabase = createServiceRoleClient()
    const { data, error } = await supabase
      .from('posts')
      .insert({
        content,
        txid,
        has_image,
        user_id: session.id,
        author_address: session.ownerAddress,
      })
      .select()
      .single()

    if (error) {
      console.error('Supabase insert error:', error)
      if (error.code === '23505') {
        return NextResponse.json(
          { error: 'Post with this txid already exists.' },
          { status: 409 }
        )
      }
      throw error
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('Failed to create post:', error)
    const message =
      error instanceof Error ? error.message : 'Failed to create post'
    return NextResponse.json({ error: message }, { status: 500 })
  }
} 