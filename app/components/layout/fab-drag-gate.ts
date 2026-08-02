/** Shared gate so a FAB drag cannot open the dropdown on pointer-up/click. */

let suppressMenuOpenUntil = 0

/** Call as soon as a FAB drag starts / ends — blocks menu open briefly. */
export function markFabDragActive() {
  suppressMenuOpenUntil = Date.now() + 800
}

/** @deprecated use markFabDragActive */
export function markFabDragEnded() {
  markFabDragActive()
}

/** True while the post-drag suppress window is active. */
export function shouldSuppressFabMenuOpen() {
  return Date.now() < suppressMenuOpenUntil
}
