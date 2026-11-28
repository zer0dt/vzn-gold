import { NextResponse } from 'next/server'

import {
  fetchIndexedBapProfile,
  resolveAuthorsByAddress,
  type BapAuthor,
  type IndexedBapProfile,
} from '@/app/lib/bap/identity'

export const dynamic = 'force-dynamic'

const MAX = 50

/** Published BAP name and avatar, same `identity/get` lookup as `/bap/[bapId]`. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    bapIds?: unknown
    addresses?: unknown
  }
  const bapIds = uniqueStrings(body.bapIds).slice(0, MAX)
  const addresses = uniqueStrings(body.addresses).slice(0, MAX)

  const [byIdRows, authors] = await Promise.all([
    Promise.all(
      bapIds.map(async (id) => [id, await fetchIndexedBapProfile(id)] as const)
    ),
    addresses.length > 0
      ? resolveAuthorsByAddress(addresses)
      : Promise.resolve(new Map<string, BapAuthor>()),
  ])

  const byId: Record<string, IndexedBapProfile> = {}
  for (const [id, profile] of byIdRows) {
    if (profile) byId[id] = profile
  }

  return NextResponse.json({
    byId,
    byAddress: Object.fromEntries(authors),
  })
}

function uniqueStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [
    ...new Set(
      value
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ]
}
