import { invalidateLockLikesSnapshot } from '@/app/lib/overlay/lock-likes'

export type OverlayCacheScope = 'posts' | 'locks'

type EpochStore = Record<OverlayCacheScope, number>

const globalStore = globalThis as typeof globalThis & {
  __vznOverlayCacheEpoch?: EpochStore
}

function getStore(): EpochStore {
  return (globalStore.__vznOverlayCacheEpoch ??= {
    posts: 0,
    locks: 0,
  })
}

export function getOverlayCacheEpoch(scope: OverlayCacheScope): number {
  return getStore()[scope]
}

export function bumpOverlayCacheEpoch(scope: OverlayCacheScope): number {
  const store = getStore()
  store[scope] += 1
  if (scope === 'locks') {
    invalidateLockLikesSnapshot()
  }
  return store[scope]
}
