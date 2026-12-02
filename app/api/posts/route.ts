import { revalidateTag } from 'next/cache'
import { getSessionUser } from '@/app/lib/auth/session'
import { NextResponse } from 'next/server'

/**
 * Posts live on the bsocial overlay after broadcast. This endpoint only
 * acknowledges that the client finished signing.
 */
export async function POST(request: Request) {
  try {
    const session = await getSessionUser()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { content, txid, has_image } = await request.json()

    if (!txid || typeof txid !== 'string') {
      return NextResponse.json(
        { error: 'Missing required field: txid' },
        { status: 400 }
      )
    }

    revalidateTag('new-feed', 'max')

    return NextResponse.json({
      txid,
      content: typeof content === 'string' ? content : null,
      has_image: Boolean(has_image),
      user_id: session.id,
      author_address: session.ownerAddress,
      created_at: new Date().toISOString(),
    })
  } catch (error) {
    console.error('Failed to acknowledge post:', error)
    const message =
      error instanceof Error ? error.message : 'Failed to acknowledge post'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
