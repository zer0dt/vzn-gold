'use client'

import { bsv } from 'scrypt-ts'
import { Hash, PublicKey as BsvPublicKey } from '@bsv/sdk'

/** Derive PKH hex from a compressed/uncompressed pubkey hex. */
export function pkhHexFromAddressPublicKey(pubKeyHex: string): string {
  const pub = BsvPublicKey.fromString(pubKeyHex)
  return Buffer.from(Hash.hash160(pub.toDER())).toString('hex')
}

/** Derive PKH hex from a legacy Base58Check address. */
export function pkhHexFromAddress(address: string): string {
  const addr = bsv.Address.fromString(address)
  return addr.hashBuffer.toString('hex')
}
