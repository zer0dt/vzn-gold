import { createHmac, timingSafeEqual } from 'crypto'
import { cookies } from 'next/headers'

export const AUTH_COOKIE_NAME = 'vzn_session'

const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30 // 30 days

export type SessionUser = {
  /** Owner address — same as ownerAddress. */
  id: string
  ownerAddress: string
  identityPublicKey: string | null
  bapId: string | null
  paymentAddress: string | null
}

type SessionPayload = SessionUser & {
  exp: number
  iat: number
}

function getSessionSecret(): string {
  const secret = process.env.AUTH_SESSION_SECRET || process.env.APP_PAYMENT_KEY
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

function signPayload(encodedPayload: string): string {
  return b64url(
    createHmac('sha256', getSessionSecret()).update(encodedPayload).digest()
  )
}

export function createSessionToken(user: SessionUser): string {
  const now = Math.floor(Date.now() / 1000)
  const payload: SessionPayload = {
    ...user,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  }
  const encoded = b64url(JSON.stringify(payload))
  return `${encoded}.${signPayload(encoded)}`
}

export function verifySessionToken(token: string): SessionUser | null {
  const [encoded, sig] = token.split('.')
  if (!encoded || !sig) return null

  const expected = signPayload(encoded)
  const sigBuf = Buffer.from(sig)
  const expectedBuf = Buffer.from(expected)
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null
  }

  try {
    const payload = JSON.parse(fromB64url(encoded).toString('utf8')) as SessionPayload
    if (
      typeof payload.id !== 'string' ||
      typeof payload.ownerAddress !== 'string' ||
      typeof payload.exp !== 'number' ||
      payload.exp < Math.floor(Date.now() / 1000)
    ) {
      return null
    }
    return {
      id: payload.id,
      ownerAddress: payload.ownerAddress,
      identityPublicKey:
        typeof payload.identityPublicKey === 'string'
          ? payload.identityPublicKey
          : null,
      bapId: typeof payload.bapId === 'string' ? payload.bapId : null,
      paymentAddress:
        typeof payload.paymentAddress === 'string' ? payload.paymentAddress : null,
    }
  } catch {
    return null
  }
}

export function sessionCookieOptions(maxAge = SESSION_TTL_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge,
  }
}

/** Read and verify the wallet session from request cookies (Server Components / Route Handlers). */
export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies()
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value
  if (!token) return null
  return verifySessionToken(token)
}

/** Middleware-friendly: verify token string from NextRequest cookies. */
export function getSessionUserFromToken(token: string | undefined): SessionUser | null {
  if (!token) return null
  return verifySessionToken(token)
}
