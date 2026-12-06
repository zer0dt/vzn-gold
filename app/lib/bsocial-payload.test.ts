import assert from 'node:assert/strict'
import test from 'node:test'
import { BSM, BigNumber, ECDSA, OP, PrivateKey, Script } from '@bsv/sdk'
import {
  appendAIPToOutputs,
  buildAIPMessageBytes,
  buildAIPMessageBytesForOutput,
  buildUnsignedBSocialOutputs,
  chunkToBytes,
  type BSocialOutput,
} from './bsocial-payload'

function buildOpReturnScript(payload: BSocialOutput): Script {
  const script = new Script()
  script.writeOpCode(OP.OP_FALSE)
  script.writeOpCode(OP.OP_RETURN)
  for (const item of payload) {
    script.writeBin(Array.from(chunkToBytes(item)))
  }
  return script
}

test('BSocial AIP signature verifies cleanly with @1sat/templates BitCom + AIP.verify()', async () => {
  const { AIP, BitCom } = await import('@1sat/templates')
  const priv = PrivateKey.fromRandom()
  const pub = priv.toPublicKey()
  const address = pub.toAddress()

  const unsignedOutputs = buildUnsignedBSocialOutputs({
    content: 'testing server wallet',
    appName: 'VZN.gold',
    type: 'post',
  })

  // Replicate signWithAIPBrc100: BSM.magicHash + ECDSA sign + compact base64
  const message = buildAIPMessageBytes(unsignedOutputs)
  const hashBuf = BSM.magicHash(message)
  const sig = ECDSA.sign(new BigNumber(hashBuf), priv, true)
  const recovery = sig.CalculateRecoveryFactor(pub, new BigNumber(hashBuf))
  const compactBase64 = sig.toCompact(recovery, true, 'base64') as string

  const signedOutputs = appendAIPToOutputs(unsignedOutputs, address, compactBase64)
  const lockingScript = buildOpReturnScript(signedOutputs[0])

  const bitcom = BitCom.decode(lockingScript)
  assert.ok(bitcom, 'BitCom.decode should parse the OP_RETURN script')

  const aips = AIP.decode(bitcom)
  assert.equal(aips.length, 1)
  assert.equal(aips[0].data.address, address)
  assert.equal(aips[0].data.signature.length, 65)
  assert.equal(aips[0].verify(), true)
})

test('BSocial reply AIP signature also verifies cleanly with @1sat/templates', async () => {
  const { AIP, BitCom } = await import('@1sat/templates')
  const priv = PrivateKey.fromRandom()
  const pub = priv.toPublicKey()
  const address = pub.toAddress()

  const unsignedOutputs = buildUnsignedBSocialOutputs({
    content: 'replying via server wallet',
    appName: 'VZN.gold',
    type: 'reply',
    replyToTxid: 'a'.repeat(64),
  })

  const message = buildAIPMessageBytes(unsignedOutputs)
  const hashBuf = BSM.magicHash(message)
  const sig = ECDSA.sign(new BigNumber(hashBuf), priv, true)
  const recovery = sig.CalculateRecoveryFactor(pub, new BigNumber(hashBuf))
  const compactBase64 = sig.toCompact(recovery, true, 'base64') as string

  const signedOutputs = appendAIPToOutputs(unsignedOutputs, address, compactBase64)
  const lockingScript = buildOpReturnScript(signedOutputs[0])

  const bitcom = BitCom.decode(lockingScript)
  assert.ok(bitcom)

  const aips = AIP.decode(bitcom)
  assert.equal(aips.length, 1)
  assert.equal(aips[0].verify(), true)
})

test('BSocial caption + image post verifies AIP independently on both outputs', async () => {
  const { AIP, BitCom } = await import('@1sat/templates')
  const priv = PrivateKey.fromRandom()
  const pub = priv.toPublicKey()
  const address = pub.toAddress()

  const imageBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const unsignedOutputs = buildUnsignedBSocialOutputs({
    content: 'caption with image',
    appName: 'VZN.gold',
    type: 'post',
    image: {
      dataBase64: Buffer.from(imageBytes).toString('base64'),
      mediaType: 'image/png',
      size: imageBytes.byteLength,
    },
  })
  assert.equal(unsignedOutputs.length, 2)

  const signatures = unsignedOutputs.map((output) => {
    const message = buildAIPMessageBytesForOutput(output)
    const hashBuf = BSM.magicHash(message)
    const sig = ECDSA.sign(new BigNumber(hashBuf), priv, true)
    const recovery = sig.CalculateRecoveryFactor(pub, new BigNumber(hashBuf))
    return sig.toCompact(recovery, true, 'base64') as string
  })

  const signedOutputs = appendAIPToOutputs(unsignedOutputs, address, signatures)
  assert.equal(signedOutputs.length, 2)

  for (const [index, signedOutput] of signedOutputs.entries()) {
    const lockingScript = buildOpReturnScript(signedOutput)
    const bitcom = BitCom.decode(lockingScript)
    assert.ok(bitcom, `BitCom.decode should parse output #${index}`)
    const aips = AIP.decode(bitcom)
    assert.equal(aips.length, 1, `output #${index} should have 1 AIP protocol`)
    assert.equal(aips[0].data.address, address)
    assert.equal(aips[0].verify(), true, `output #${index} AIP signature should verify`)
  }
})
