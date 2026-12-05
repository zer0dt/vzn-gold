import { Inscription } from '@1sat/templates'
import { getOneSatStackUrl, overlayUpstreamHeaders } from '@/app/lib/overlay-url'
import { Transaction } from '@bsv/sdk'

/** Bitcom B protocol address — data / content-type / encoding / filename. */
const B_PROTOCOL = '19HxigV4QyBv3tHpQVcUEQyq1pzZVdoAut'

export type ExtractedBMedia = {
  data: Uint8Array
  contentType: string
  encoding: string
  source?: 'b-protocol' | 'ordinal'
}

function parsePushData(buf: Uint8Array): Uint8Array[] {
  const pushes: Uint8Array[] = []
  let i = 0
  while (i < buf.length) {
    const op = buf[i++]
    if (op === 0) {
      pushes.push(new Uint8Array(0))
      continue
    }
    if (op >= 1 && op <= 75) {
      pushes.push(buf.subarray(i, i + op))
      i += op
      continue
    }
    if (op === 0x4c) {
      const n = buf[i++]
      pushes.push(buf.subarray(i, i + n))
      i += n
      continue
    }
    if (op === 0x4d) {
      const n = buf[i] | (buf[i + 1] << 8)
      i += 2
      pushes.push(buf.subarray(i, i + n))
      i += n
      continue
    }
    if (op === 0x4e) {
      const n = buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24)
      i += 4
      pushes.push(buf.subarray(i, i + n))
      i += n
      continue
    }
    // Hit a non-push opcode (e.g. pipe `|` separators in multi-protocol scripts).
    break
  }
  return pushes
}

function utf8(bytes: Uint8Array | undefined): string {
  if (!bytes || bytes.length === 0) return ''
  return new TextDecoder().decode(bytes)
}

/**
 * Pull a B-protocol file out of a raw transaction output. Used when GorillaPool/ORDFS
 * have not indexed the content yet (common for unconfirmed Twetch posts).
 */
export function extractBMediaFromTxBinary(
  txBinary: number[] | Uint8Array,
  vout: number
): ExtractedBMedia | null {
  const tx = Transaction.fromBinary(Array.from(txBinary))
  const output = tx.outputs[vout]
  if (!output?.lockingScript?.chunks) return null

  // @bsv/sdk often collapses OP_RETURN pushdata into the OP_RETURN chunk's `.data`.
  const returnChunk = output.lockingScript.chunks.find((chunk) => chunk.op === 0x6a)
  const payload = returnChunk?.data
  if (!payload || payload.length === 0) return null

  const pushes = parsePushData(payload instanceof Uint8Array ? payload : new Uint8Array(payload))
  const protocolIndex = pushes.findIndex((push) => utf8(push) === B_PROTOCOL)
  if (protocolIndex < 0) return null

  const data = pushes[protocolIndex + 1]
  const contentType = utf8(pushes[protocolIndex + 2]) || 'application/octet-stream'
  const encoding = utf8(pushes[protocolIndex + 3])
  if (!data || data.length === 0) return null

  return { data, contentType, encoding, source: 'b-protocol' }
}

/**
 * Extract a 1Sat / ordinals inscription (`OP_0 OP_IF "ord" …`) from a locking
 * script. Used for BAP avatar/cover inscriptions that are not Bitcom B.
 */
export function extractOrdMediaFromTxBinary(
  txBinary: number[] | Uint8Array,
  vout: number
): ExtractedBMedia | null {
  const tx = Transaction.fromBinary(Array.from(txBinary))
  const output = tx.outputs[vout]
  if (!output?.lockingScript) return null

  try {
    const decoded = Inscription.decode(output.lockingScript)
    const content = decoded?.file?.content
    if (!content || content.length === 0) return null
    const contentType =
      typeof decoded.file.type === 'string' && decoded.file.type.trim()
        ? decoded.file.type.trim()
        : 'application/octet-stream'
    return {
      data: content instanceof Uint8Array ? content : new Uint8Array(content),
      contentType,
      encoding: 'binary',
      source: 'ordinal',
    }
  } catch {
    return null
  }
}

async function fetchRawTxBinary(txid: string): Promise<Uint8Array | null> {
  // Prefer local 1sat-stack BEEF store (LRU -> filesystem -> JungleBus) before external APIs.
  try {
    const stackUrl = getOneSatStackUrl()
    const stackRes = await fetch(
      `${stackUrl}/1sat/beef/${encodeURIComponent(txid)}/tx`,
      {
        headers: overlayUpstreamHeaders(stackUrl),
        cache: 'no-store',
      }
    )
    if (stackRes.ok) {
      const bytes = new Uint8Array(await stackRes.arrayBuffer())
      if (bytes.length > 60 && bytes[0] !== 0x7b) return bytes
    }
  } catch {
    // fall through to Bitails / WOC
  }

  // Bitails usually has fresh Twetch txs while WhatsOnChain still 404s.
  try {
    const bitails = await fetch(`https://api.bitails.io/download/tx/${txid}`, {
      cache: 'no-store',
    })
    if (bitails.ok) {
      const bytes = new Uint8Array(await bitails.arrayBuffer())
      if (bytes.length > 60 && bytes[0] !== 0x7b) return bytes
    }
  } catch {
    // try WOC
  }

  try {
    const woc = await fetch(`https://api.whatsonchain.com/v1/bsv/main/tx/${txid}/hex`, {
      cache: 'no-store',
    })
    if (!woc.ok) return null
    const hex = (await woc.text()).trim().replace(/^"|"$/g, '')
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) return null
    const bytes = new Uint8Array(hex.length / 2)
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
    }
    return bytes
  } catch {
    return null
  }
}

export async function extractBMediaFromNetwork(
  txid: string,
  vout: number
): Promise<ExtractedBMedia | null> {
  const raw = await fetchRawTxBinary(txid)
  if (!raw) return null
  try {
    return (
      extractBMediaFromTxBinary(raw, vout) ??
      extractOrdMediaFromTxBinary(raw, vout)
    )
  } catch {
    return null
  }
}
