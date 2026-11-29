/**
 * BRC-162 binary token prefix (BSV-21 without the JSON inscription):
 *
 *   <push "BSV21"> <push 36-byte id | OP_0> OP_2DROP
 *   <amount> <push CBOR payload | OP_0> OP_2DROP <rest of lock>
 *
 * The id is the deploy outpoint as internal-order txid ‖ uint32 LE vout.
 */

export const BRC162_TAG_HEX = '054253563231'

export type Brc162Output = {
  /** Display `txid_vout`; null on the deploy output itself. */
  tokenId: string | null
  amt: string
  /** Token symbol from deploy CBOR payload, if present. */
  sym?: string
  /** Token decimals from deploy CBOR payload, if present. */
  dec?: number
  /** Lock after the prefix (e.g. the reward's P2PKH), lowercase hex. */
  restHex: string
}

export function isBrc162Script(scriptHex: string): boolean {
  return scriptHex.toLowerCase().startsWith(BRC162_TAG_HEX)
}

function readPush(hex: string, at: number): { op: number; data: string; next: number } | null {
  const op = parseInt(hex.slice(at, at + 2), 16)
  if (Number.isNaN(op)) return null
  let len = 0
  let next = at + 2
  if (op >= 0x01 && op <= 0x4b) len = op
  else if (op === 0x4c) {
    len = parseInt(hex.slice(next, next + 2), 16)
    next += 2
  } else if (op === 0x4d) {
    len = parseInt(hex.slice(next + 2, next + 4) + hex.slice(next, next + 2), 16)
    next += 4
  } else {
    return { op, data: '', next }
  }
  if (Number.isNaN(len) || next + len * 2 > hex.length) return null
  return { op, data: hex.slice(next, next + len * 2), next: next + len * 2 }
}

function leHexToBigInt(hex: string): bigint {
  let n = BigInt(0)
  for (let i = hex.length - 2; i >= 0; i -= 2) {
    n = (n << BigInt(8)) | BigInt(parseInt(hex.slice(i, i + 2), 16))
  }
  return n
}

function wireToTokenId(wire: string): string {
  const txid = (wire.slice(0, 64).match(/../g) ?? []).reverse().join('')
  const vout = Number(leHexToBigInt(wire.slice(64, 72)))
  return `${txid}_${vout}`
}

function decodeCborDeployMeta(hex: string): { sym?: string; dec?: number } {
  if (!hex || hex.length % 2 !== 0) return {}
  const buf = new Uint8Array(hex.length / 2)
  for (let i = 0; i < buf.length; i++) buf[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  let pos = 0
  const td = new TextDecoder()
  const readArg = (addl: number): number => {
    if (addl < 24) return addl
    if (addl === 24) return buf[pos++]
    if (addl === 25) {
      const v = (buf[pos] << 8) | buf[pos + 1]
      pos += 2
      return v
    }
    if (addl === 26) {
      const v = ((buf[pos] << 24) | (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3]) >>> 0
      pos += 4
      return v
    }
    throw new Error('unsupported cbor')
  }
  const readVal = (): unknown => {
    if (pos >= buf.length) throw new Error('eof')
    const ib = buf[pos++]
    const major = ib >> 5
    const addl = ib & 0x1f
    const n = readArg(addl)
    if (major === 0) return n
    if (major === 2) {
      const out = buf.slice(pos, pos + n)
      pos += n
      return out
    }
    if (major === 3) {
      const out = td.decode(buf.slice(pos, pos + n))
      pos += n
      return out
    }
    if (major === 5) {
      const obj: Record<string, unknown> = {}
      for (let i = 0; i < n; i++) {
        const k = readVal()
        const v = readVal()
        if (typeof k === 'string') obj[k] = v
      }
      return obj
    }
    return undefined
  }
  try {
    const val = readVal()
    if (!val || typeof val !== 'object' || Array.isArray(val)) return {}
    const m = val as Record<string, unknown>
    const sym = typeof m.sym === 'string' && m.sym.trim() ? m.sym.trim() : undefined
    const dec = typeof m.dec === 'number' && Number.isInteger(m.dec) && m.dec >= 0 && m.dec <= 18 ? m.dec : undefined
    return { ...(sym ? { sym } : {}), ...(dec !== undefined ? { dec } : {}) }
  } catch {
    return {}
  }
}

/** Decode a BRC-162 value or deploy output; null for anything else (incl. authority). */
export function decodeBrc162(scriptHex: string): Brc162Output | null {
  const hex = scriptHex.toLowerCase()
  if (!hex.startsWith(BRC162_TAG_HEX)) return null
  const id = readPush(hex, BRC162_TAG_HEX.length)
  if (!id || (id.op !== 0 && id.data.length !== 72)) return null
  if (hex.slice(id.next, id.next + 2) !== '6d') return null
  const amtEl = readPush(hex, id.next + 2)
  if (!amtEl) return null
  let amount: bigint
  if (amtEl.op >= 0x51 && amtEl.op <= 0x60) amount = BigInt(amtEl.op - 0x50)
  else if (amtEl.data.length > 0 && amtEl.data.length <= 18) amount = leHexToBigInt(amtEl.data)
  else return null
  if (amount <= BigInt(0)) return null
  const payload = readPush(hex, amtEl.next)
  if (!payload || hex.slice(payload.next, payload.next + 2) !== '6d') return null
  const meta = id.op === 0 && payload.data ? decodeCborDeployMeta(payload.data) : {}
  return {
    tokenId: id.op === 0 ? null : wireToTokenId(id.data),
    amt: amount.toString(),
    ...meta,
    restHex: hex.slice(payload.next + 2),
  }
}
