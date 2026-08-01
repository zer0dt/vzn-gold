import { createHmac, randomBytes, timingSafeEqual } from 'crypto'

const CHALLENGE_TTL_SECONDS = 5 * 60

type ChallengePayload = {
  nonce: string
  exp: number
}

function getSecret(): string {
  const secret =
    process.env.AUTH_SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.APP_PAYMENT_KEY
  if (!secret) {
    throw new Error('AUTH_SESSION_SECRET is not configured')
  }
  return secret
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function fromB64url(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/')
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4))
  return Buffer.from(padded + pad, 'base64')
}

function sign(encoded: string): string {
  return b64url(createHmac('sha256', getSecret()).update(encoded).digest())
}

/** Opaque challenge string the wallet must BSM-sign. */
export function createAuthChallenge(): string {
  const payload: ChallengePayload = {
    nonce: randomBytes(24).toString('hex'),
    exp: Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS,
  }
  const encoded = b64url(JSON.stringify(payload))
  return `${encoded}.${sign(encoded)}`
}

export function assertValidChallenge(challenge: string): void {
  const [encoded, sig] = challenge.split('.')
  if (!encoded || !sig) {
    throw new Error('Invalid challenge')
  }
  const expected = sign(encoded)
  const sigBuf = Buffer.from(sig)
  const expectedBuf = Buffer.from(expected)
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    throw new Error('Invalid challenge signature')
  }
  const payload = JSON.parse(fromB64url(encoded).toString('utf8')) as ChallengePayload
  if (
    typeof payload.nonce !== 'string' ||
    typeof payload.exp !== 'number' ||
    payload.exp < Math.floor(Date.now() / 1000)
  ) {
    throw new Error('Challenge expired or malformed')
  }
}

/** Human-readable message bound into the BSM signature. */
export function challengeMessage(challenge: string): string {
  return `VZN.gold login\n${challenge}`
}
