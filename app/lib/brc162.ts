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
  return {
    tokenId: id.op === 0 ? null : wireToTokenId(id.data),
    amt: amount.toString(),
    restHex: hex.slice(payload.next + 2),
  }
}
