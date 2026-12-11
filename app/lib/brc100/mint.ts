'use client'

import { Hash, PublicKey as BsvPublicKey, Utils } from '@bsv/sdk'

/** Derive PKH hex from a compressed/uncompressed pubkey hex. */
export function pkhHexFromAddressPublicKey(pubKeyHex: string): string {
  const pub = BsvPublicKey.fromString(pubKeyHex)
  return Utils.toHex(Hash.hash160(pub.toDER() as number[]))
}

/** Derive PKH hex from a legacy Base58Check address. */
export function pkhHexFromAddress(address: string): string {
  const { data } = Utils.fromBase58Check(address, 'hex')
  const hex = typeof data === 'string' ? data : Utils.toHex(data)
  if (hex.length !== 40) {
    throw new Error(`Invalid BSV P2PKH address: ${address}`)
  }
  return hex
}
