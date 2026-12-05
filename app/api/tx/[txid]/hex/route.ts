import { NextResponse } from 'next/server'

import { getRawTransactionHexForTxid } from '@/app/lib/beef-cache'

export async function GET(
  _request: Request,
  context: { params: Promise<{ txid: string }> }
) {
  const { txid } = await context.params
  const normalized = txid?.trim().toLowerCase() ?? ''
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    return NextResponse.json({ error: 'Invalid txid' }, { status: 400 })
  }

  try {
    const hex = await getRawTransactionHexForTxid(normalized)
    return new Response(hex, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Transaction not found'
    return NextResponse.json({ error: message }, { status: 404 })
  }
}
