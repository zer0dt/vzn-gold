import { BSM, Hash, ProtoWallet, PublicKey, Signature, Utils } from '@bsv/sdk'
import {
  assertValidChallenge,
  challengeMessage,
} from '@/app/lib/auth/challenge'
import type { IndexedBapIdentity } from '@/app/lib/bap/identity'
import {
  BRC100_AUTH_KEY_ID,
  BRC100_AUTH_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'

export class AuthVerifyError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AuthVerifyError'
    this.status = status
  }
}

export type VerifyLoginBody = {
  challenge?: unknown
  publicKey?: unknown
  signature?: unknown
  /** Optional identity-0 proof when signing with a rotated BAP key (identity-{N}). */
  rootPublicKey?: unknown
  rootSignature?: unknown
  /** Optional BRC-100 master identityKey + BRC-43 `anyone` proof over the challenge. */
  identityPublicKey?: unknown
  identitySignature?: unknown
  paymentAddress?: unknown
}

export type VerifiedLoginIdentity = {
  ownerAddress: string
  bapId: string | null
  identityPublicKey: string | null
  paymentAddress: string | null
}

type VerifyLoginDeps = {
  fetchBapIdentityByAddress?: (
    address: string
  ) => Promise<IndexedBapIdentity | null>
}

function deriveBapIdFromRootAddress(address: string): string | null {
  const trimmed = address.trim()
  if (!trimmed) return null
  try {
    return Utils.toBase58(Hash.hash160(trimmed, 'utf8'))
  } catch {
    return null
  }
}

function identityAddresses(identity: IndexedBapIdentity | null): string[] {
  if (!identity) return []
  const values = [
    identity.currentAddress,
    identity.rootAddress,
    ...(identity.addresses ?? []).map((row) => row.address),
  ]
  return [...new Set(values.map((v) => v?.trim()).filter(Boolean))] as string[]
}

function verifyBsmCompactSignature(
  message: number[],
  publicKeyHex: string,
  signatureB64: string,
  errorMessage: string
): PublicKey {
  let publicKey: PublicKey
  let signature: Signature
  try {
    publicKey = PublicKey.fromString(publicKeyHex)
    signature = Signature.fromCompact(signatureB64, 'base64')
  } catch {
    throw new AuthVerifyError(401, errorMessage)
  }

  let valid = false
  try {
    valid = BSM.verify(message, signature, publicKey)
  } catch {
    valid = false
  }
  if (!valid) {
    throw new AuthVerifyError(401, errorMessage)
  }
  return publicKey
}

async function verifyBrc100IdentitySignature(
  message: number[],
  identityPublicKey: string,
  identitySignatureB64: string
): Promise<string> {
  let sigBytes: number[]
  try {
    PublicKey.fromString(identityPublicKey)
    sigBytes = Utils.toArray(identitySignatureB64, 'base64')
  } catch {
    throw new AuthVerifyError(401, 'Invalid identity key signature')
  }
  if (sigBytes.length === 0) {
    throw new AuthVerifyError(401, 'Invalid identity key signature')
  }

  try {
    const verifier = new ProtoWallet('anyone')
    const { valid } = await verifier.verifySignature({
      data: message,
      signature: sigBytes,
      protocolID: BRC100_AUTH_PROTOCOL_ID,
      keyID: BRC100_AUTH_KEY_ID,
      counterparty: identityPublicKey,
    })
    if (!valid) {
      throw new AuthVerifyError(401, 'Invalid identity key signature')
    }
  } catch (error) {
    if (error instanceof AuthVerifyError) throw error
    throw new AuthVerifyError(401, 'Invalid identity key signature')
  }

  return identityPublicKey
}

/**
 * Cryptographically verify a login request and derive `ownerAddress`, `bapId`,
 * and `identityPublicKey` strictly from verified signatures (and on-chain BAP
 * linkage for the verified signing address), never from untrusted body fields.
 */
export async function verifyLoginProof(
  body: VerifyLoginBody,
  deps?: VerifyLoginDeps
): Promise<VerifiedLoginIdentity> {
  const challenge = typeof body.challenge === 'string' ? body.challenge : ''
  const publicKeyHex =
    typeof body.publicKey === 'string' ? body.publicKey.trim() : ''
  const signatureB64 =
    typeof body.signature === 'string' ? body.signature.trim() : ''
  const rootPublicKeyHex =
    typeof body.rootPublicKey === 'string' ? body.rootPublicKey.trim() : ''
  const rootSignatureB64 =
    typeof body.rootSignature === 'string' ? body.rootSignature.trim() : ''
  const identityPublicKey =
    typeof body.identityPublicKey === 'string'
      ? body.identityPublicKey.trim()
      : ''
  const identitySignatureB64 =
    typeof body.identitySignature === 'string'
      ? body.identitySignature.trim()
      : ''
  const paymentAddress =
    typeof body.paymentAddress === 'string' && body.paymentAddress.trim()
      ? body.paymentAddress.trim()
      : null

  if (!challenge || !publicKeyHex || !signatureB64) {
    throw new AuthVerifyError(
      400,
      'challenge, publicKey, and signature are required'
    )
  }

  try {
    assertValidChallenge(challenge)
  } catch (error) {
    throw new AuthVerifyError(
      400,
      error instanceof Error ? error.message : 'Invalid challenge'
    )
  }

  const message = Utils.toArray(challengeMessage(challenge), 'utf8')

  // 1. Verify primary BAP signing key proof.
  const signingPubKey = verifyBsmCompactSignature(
    message,
    publicKeyHex,
    signatureB64,
    'Invalid wallet signature'
  )
  const signedAddress = signingPubKey.toAddress()

  // 2. If a distinct root key (identity-0) is claimed, require its signature over
  //    the same challenge so ownerAddress/bapId are cryptographically proven.
  let verifiedRootAddress: string | null = null
  if (rootPublicKeyHex && rootPublicKeyHex !== publicKeyHex) {
    if (!rootSignatureB64) {
      throw new AuthVerifyError(401, 'Root identity signature is required')
    }
    const rootPubKey = verifyBsmCompactSignature(
      message,
      rootPublicKeyHex,
      rootSignatureB64,
      'Invalid root identity signature'
    )
    verifiedRootAddress = rootPubKey.toAddress()
  } else if (!rootPublicKeyHex && rootSignatureB64) {
    throw new AuthVerifyError(
      400,
      'rootPublicKey is required when rootSignature is provided'
    )
  }

  // 3. Resolve BAP identity for the verified signing address.
  const lookupByAddress =
    deps?.fetchBapIdentityByAddress ??
    (await import('@/app/lib/bap/identity')).fetchBapIdentityByAddress
  const indexed = await lookupByAddress(signedAddress).catch(() => null)
  const indexedMatchesSigned =
    indexed !== null &&
    Boolean(indexed.idKey) &&
    identityAddresses(indexed).includes(signedAddress)

  let ownerAddress: string
  let bapId: string | null

  if (verifiedRootAddress) {
    const derivedRootBapId = deriveBapIdFromRootAddress(verifiedRootAddress)
    if (indexedMatchesSigned && indexed) {
      const matchesRoot =
        (derivedRootBapId !== null && indexed.idKey === derivedRootBapId) ||
        indexed.rootAddress?.trim() === verifiedRootAddress
      if (!matchesRoot) {
        throw new AuthVerifyError(
          401,
          'Signing key does not belong to the proven root identity'
        )
      }
      ownerAddress = verifiedRootAddress
      bapId = indexed.idKey
    } else {
      ownerAddress = verifiedRootAddress
      bapId = derivedRootBapId
    }
  } else if (indexedMatchesSigned && indexed) {
    ownerAddress = indexed.rootAddress?.trim() || signedAddress
    bapId = indexed.idKey
  } else {
    ownerAddress = signedAddress
    bapId = deriveBapIdFromRootAddress(signedAddress)
  }

  // 4. Verify optional BRC-100 master identityPublicKey via BRC-43 `anyone` proof.
  let verifiedIdentityPublicKey: string | null = null
  if (identityPublicKey) {
    if (!identitySignatureB64) {
      throw new AuthVerifyError(401, 'Identity key signature is required')
    }
    verifiedIdentityPublicKey = await verifyBrc100IdentitySignature(
      message,
      identityPublicKey,
      identitySignatureB64
    )
  } else if (identitySignatureB64) {
    throw new AuthVerifyError(
      400,
      'identityPublicKey is required when identitySignature is provided'
    )
  }

  return {
    ownerAddress,
    bapId,
    identityPublicKey: verifiedIdentityPublicKey,
    paymentAddress,
  }
}
