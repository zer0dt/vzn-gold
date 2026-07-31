'use client'

import {
  BSM,
  BigNumber,
  PublicKey,
  Signature,
} from '@bsv/sdk'
import type { AIPSignatureData } from '@/app/lib/aip-signer'
import {
  BRC100_BAP_KEY_ID,
  BRC100_BAP_PROTOCOL_ID,
} from '@/app/lib/brc100/constants'
import { getBrc100WalletClient } from '@/app/lib/brc100/client'
import {
  buildAIPMessageBytes,
  buildUnsignedBSocialOutputs,
  DEFAULT_APP_NAME,
  type BSocialImagePayload,
  type BSocialPostType,
} from '@/app/lib/bsocial-payload'

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || DEFAULT_APP_NAME

/**
 * Sign BSocial content with a BRC-100 wallet using BIP137/BSM-compatible AIP.
 * Computes BSM.magicHash locally, asks the wallet to sign that hash, then
 * packs a compact recoverable signature for BITCOIN_ECDSA AIP fields.
 */
export async function signWithAIPBrc100(
  content: string,
  replyToTxid?: string,
  image?: BSocialImagePayload,
  type: BSocialPostType = replyToTxid ? 'reply' : 'post'
): Promise<AIPSignatureData | null> {
  try {
    const wallet = getBrc100WalletClient()
    await wallet.connectToSubstrate()

    const outputs = buildUnsignedBSocialOutputs({
      content,
      appName: APP_NAME,
      type,
      replyToTxid,
      image,
    })
    if (outputs.length === 0) {
      return null
    }

    const message = buildAIPMessageBytes(outputs)
    const hashBuf = BSM.magicHash(message)

    const [{ signature: derSig }, { publicKey: pubKeyHex }] = await Promise.all([
      wallet.createSignature({
        hashToDirectlySign: hashBuf,
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID: BRC100_BAP_KEY_ID,
        counterparty: 'self',
      }),
      wallet.getPublicKey({
        protocolID: BRC100_BAP_PROTOCOL_ID,
        keyID: BRC100_BAP_KEY_ID,
        counterparty: 'self',
        forSelf: true,
      }),
    ])

    const publicKey = PublicKey.fromString(pubKeyHex)
    const signature = Signature.fromDER(derSig)
    const recovery = signature.CalculateRecoveryFactor(
      publicKey,
      new BigNumber(hashBuf)
    )
    const compactBase64 = signature.toCompact(recovery, true, 'base64') as string

    return {
      signature: compactBase64,
      address: publicKey.toAddress(),
    }
  } catch (error) {
    console.error('[brc100] AIP signing failed:', error)
    return null
  }
}
