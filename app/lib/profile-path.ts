/** Build the canonical public profile path (`/bap/<id>`). */
export function profilePath(profile: {
  bap_id?: string | null
} | null | undefined): string | null {
  const bapId = profile?.bap_id?.trim()
  return bapId ? `/bap/${bapId}` : null
}
