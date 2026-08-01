/** Build the preferred public profile path (BAP canonical first). */
export function profilePath(profile: {
  bap_id?: string | null
  username?: string | null
  user_id?: string | null
} | null | undefined): string | null {
  if (!profile) return null
  if (profile.bap_id?.trim()) return `/bap/${profile.bap_id.trim()}`
  if (profile.username?.trim()) return `/${profile.username.trim()}`
  if (profile.user_id?.trim()) return `/${profile.user_id.trim()}`
  return null
}
