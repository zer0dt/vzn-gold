import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BSM,
  BigNumber,
  PrivateKey,
  ProtoWallet,
  PublicKey,
  Signature,
  Utils,
} from '@bsv/sdk'
import { createAuthChallenge, challengeMessage } from './challenge'
import { AuthVerifyError, verifyLoginProof } from './verify-login'
import { Hash } from '@bsv/sdk'
const bapIdFromRootAddress = (addr: string) => Utils.toBase58(Hash.hash160(addr, 'utf8'))
import {
  BRC100_AUTH_KEY_ID,
  BRC100_AUTH_PROTOCOL_ID,
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
} from '../brc100/constants'

process.env.AUTH_SESSION_SECRET ||= 'test-auth-secret-for-verify-login'

async function signBapChallenge(
  wallet: ProtoWallet,
  challenge: string,
  keyID: string
): Promise<{ publicKey: string; signature: string; address: string }> {
  const message = Utils.toArray(challengeMessage(challenge), 'utf8')
  const hashBuf = BSM.magicHash(message)
  const [{ signature: derSig }, { publicKey }] = await Promise.all([
    wallet.createSignature({
      hashToDirectlySign: hashBuf,
      protocolID: BRC100_BAP_PROTOCOL_ID,
      keyID,
      counterparty: 'self',
    }),
    wallet.getPublicKey({
      protocolID: BRC100_BAP_PROTOCOL_ID,
      keyID,
      counterparty: 'self',
      forSelf: true,
    }),
  ])
  const pub = PublicKey.fromString(publicKey)
  const sig = Signature.fromDER(derSig)
  const recovery = sig.CalculateRecoveryFactor(pub, new BigNumber(hashBuf))
  return {
    publicKey,
    signature: sig.toCompact(recovery, true, 'base64') as string,
    address: pub.toAddress(),
  }
}

async function signIdentityChallenge(
  wallet: ProtoWallet,
  challenge: string
): Promise<{ identityPublicKey: string; identitySignature: string }> {
  const message = Utils.toArray(challengeMessage(challenge), 'utf8')
  const [{ publicKey: identityPublicKey }, { signature: derSig }] =
    await Promise.all([
      wallet.getPublicKey({ identityKey: true }),
      wallet.createSignature({
        data: message,
        protocolID: BRC100_AUTH_PROTOCOL_ID,
        keyID: BRC100_AUTH_KEY_ID,
        counterparty: 'anyone',
      }),
    ])
  return {
    identityPublicKey,
    identitySignature: Utils.toBase64(derSig),
  }
}

test('derives ownerAddress, bapId, and identityPublicKey strictly from verified signatures', async () => {
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const challenge = createAuthChallenge()
  const bap = await signBapChallenge(wallet, challenge, BRC100_BAP_KEY_ID)
  const id = await signIdentityChallenge(wallet, challenge)

  const verified = await verifyLoginProof(
    {
      challenge,
      publicKey: bap.publicKey,
      signature: bap.signature,
      identityPublicKey: id.identityPublicKey,
      identitySignature: id.identitySignature,
      // Attempt to inject spoofed fields — must be ignored
      ...({
        ownerAddress: '1SpoofedAddress111111111111111111',
        bapId: 'SpoofedBapId1234567890',
      } as Record<string, unknown>),
    },
    { fetchBapIdentityByAddress: async () => null }
  )

  assert.equal(verified.ownerAddress, bap.address)
  assert.equal(verified.bapId, bapIdFromRootAddress(bap.address))
  assert.equal(verified.identityPublicKey, id.identityPublicKey)
})

test('rejects unverified identityPublicKey (missing or forged identitySignature)', async () => {
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const otherWallet = new ProtoWallet(PrivateKey.fromRandom())
  const challenge = createAuthChallenge()
  const bap = await signBapChallenge(wallet, challenge, BRC100_BAP_KEY_ID)
  const otherId = await signIdentityChallenge(otherWallet, challenge)
  const { publicKey: victimIdentityKey } = await otherWallet.getPublicKey({
    identityKey: true,
  })
  const ownId = await signIdentityChallenge(wallet, challenge)

  await assert.rejects(
    () =>
      verifyLoginProof(
        {
          challenge,
          publicKey: bap.publicKey,
          signature: bap.signature,
          identityPublicKey: victimIdentityKey,
        },
        { fetchBapIdentityByAddress: async () => null }
      ),
    (err: unknown) =>
      err instanceof AuthVerifyError && err.status === 401
  )

  await assert.rejects(
    () =>
      verifyLoginProof(
        {
          challenge,
          publicKey: bap.publicKey,
          signature: bap.signature,
          identityPublicKey: victimIdentityKey,
          identitySignature: ownId.identitySignature,
        },
        { fetchBapIdentityByAddress: async () => null }
      ),
    (err: unknown) =>
      err instanceof AuthVerifyError && err.status === 401
  )

  // Valid when signed by the actual holder of victimIdentityKey
  const ok = await verifyLoginProof(
    {
      challenge,
      publicKey: bap.publicKey,
      signature: bap.signature,
      identityPublicKey: otherId.identityPublicKey,
      identitySignature: otherId.identitySignature,
    },
    { fetchBapIdentityByAddress: async () => null }
  )
  assert.equal(ok.identityPublicKey, otherId.identityPublicKey)
})

test('supports rotated BAP key (identity-1) with verified identity-0 root proof', async () => {
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const challenge = createAuthChallenge()
  const root = await signBapChallenge(wallet, challenge, 'identity-0')
  const rotated = await signBapChallenge(wallet, challenge, 'identity-1')
  const expectedBapId = bapIdFromRootAddress(root.address)!

  const verified = await verifyLoginProof(
    {
      challenge,
      publicKey: rotated.publicKey,
      signature: rotated.signature,
      rootPublicKey: root.publicKey,
      rootSignature: root.signature,
    },
    {
      fetchBapIdentityByAddress: async (addr) =>
        addr === rotated.address
          ? {
              idKey: expectedBapId,
              rootAddress: root.address,
              currentAddress: rotated.address,
            }
          : null,
    }
  )

  assert.equal(verified.ownerAddress, root.address)
  assert.equal(verified.bapId, expectedBapId)
})

test('rejects rotated BAP key when rootSignature is missing or conflicts with on-chain BAP identity', async () => {
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const otherWallet = new ProtoWallet(PrivateKey.fromRandom())
  const challenge = createAuthChallenge()
  const root = await signBapChallenge(wallet, challenge, 'identity-0')
  const rotated = await signBapChallenge(wallet, challenge, 'identity-1')
  const otherRoot = await signBapChallenge(otherWallet, challenge, 'identity-0')

  // Missing rootSignature
  await assert.rejects(
    () =>
      verifyLoginProof(
        {
          challenge,
          publicKey: rotated.publicKey,
          signature: rotated.signature,
          rootPublicKey: root.publicKey,
        },
        { fetchBapIdentityByAddress: async () => null }
      ),
    (err: unknown) => err instanceof AuthVerifyError && err.status === 401
  )

  // On-chain BAP identity for rotated key belongs to wallet, not otherWallet
  await assert.rejects(
    () =>
      verifyLoginProof(
        {
          challenge,
          publicKey: rotated.publicKey,
          signature: rotated.signature,
          rootPublicKey: otherRoot.publicKey,
          rootSignature: otherRoot.signature,
        },
        {
          fetchBapIdentityByAddress: async () => ({
            idKey: bapIdFromRootAddress(root.address)!,
            rootAddress: root.address,
            currentAddress: rotated.address,
          }),
        }
      ),
    (err: unknown) => err instanceof AuthVerifyError && err.status === 401
  )
})

test('resolves rotated BAP key from verified on-chain record when no root proof is sent', async () => {
  const wallet = new ProtoWallet(PrivateKey.fromRandom())
  const challenge = createAuthChallenge()
  const root = await signBapChallenge(wallet, challenge, 'identity-0')
  const rotated = await signBapChallenge(wallet, challenge, 'identity-1')
  const expectedBapId = bapIdFromRootAddress(root.address)!

  const verified = await verifyLoginProof(
    {
      challenge,
      publicKey: rotated.publicKey,
      signature: rotated.signature,
    },
    {
      fetchBapIdentityByAddress: async (addr) =>
        addr === rotated.address
          ? {
              idKey: expectedBapId,
              rootAddress: root.address,
              currentAddress: rotated.address,
            }
          : null,
    }
  )

  assert.equal(verified.ownerAddress, root.address)
  assert.equal(verified.bapId, expectedBapId)
})
