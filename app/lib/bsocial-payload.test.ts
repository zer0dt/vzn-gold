import assert from 'node:assert/strict'
import test from 'node:test'
import { BSM, BigNumber, ECDSA, OP, PrivateKey, Script } from '@bsv/sdk'
import {
  appendAIPToOutputs,
  buildAIPMessageBytes,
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
