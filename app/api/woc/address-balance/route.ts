import { NextResponse } from 'next/server'

import { fetchWhatsOnChain } from '@/app/lib/woc-retry-fetch'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WOC = 'https://api.whatsonchain.com/v1/bsv/main/address'

function isAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{25,40}$/.test(value)
}

async function readUnspent(address: string, path: string): Promise<{ result: unknown[] }> {
  const response = await fetchWhatsOnChain(`${WOC}/${address}/${path}`)
  if (response.status === 404) return { result: [] }
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`WhatsOnChain ${path} failed (${response.status})`)
  }
  const data = JSON.parse(text) as { result?: unknown[]; error?: string }
  if (data.error) throw new Error(data.error)
  return { result: Array.isArray(data.result) ? data.result : [] }
}

/** Same-origin balance lookup. Browser calls to WhatsOnChain 429 without CORS and surface as "Failed to fetch". */
export async function GET(request: Request) {
  const address = new URL(request.url).searchParams.get('address')?.trim() ?? ''
  if (!isAddress(address)) {
    return NextResponse.json({ error: 'A payment address is required' }, { status: 400 })
  }

  try {
    const all = await readUnspent(address, 'unspent/all')
    const confirmed = await readUnspent(address, 'confirmed/unspent')
    const unconfirmed = await readUnspent(address, 'unconfirmed/unspent')
    return NextResponse.json({ all, confirmed, unconfirmed })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Balance lookup failed'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
