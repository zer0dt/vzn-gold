import { NextResponse, type NextRequest } from 'next/server'
import {
  AUTH_COOKIE_NAME,
  getSessionUserFromToken,
} from '@/app/lib/auth/session'

const PROTECTED_PAGE_PREFIXES = ['/basket', '/wallet', '/profile', '/vault']

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value
  const user = getSessionUserFromToken(token)

  const isProtectedPage = PROTECTED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )

  if (!user && isProtectedPage) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  return NextResponse.next({ request })
}
