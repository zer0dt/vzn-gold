/** Local logos for well-known BSocial apps when the author has no profile avatar. */
const APP_AVATARS: Record<string, string> = {
  twetch: '/avatars/twetch.jpg',
  treechat: '/avatars/treechat.png',
  treechat_staging: '/avatars/treechat.png',
  treechat_development: '/avatars/treechat.png',
}

export function appAvatarUrl(app: string | null | undefined): string | null {
  if (!app) return null
  return APP_AVATARS[app.toLowerCase()] ?? null
}
