import { NextResponse } from 'next/server'

/** Legacy Supabase OAuth callback — redirect to wallet login. */
export async function GET(request: Request) {
  const { origin } = new URL(request.url)
  return NextResponse.redirect(`${origin}/login`)
}
