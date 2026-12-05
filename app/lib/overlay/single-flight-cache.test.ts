import assert from 'node:assert/strict'
import test from 'node:test'

import {
  setBoundedMapEntry,
  SingleFlightCache,
} from '@/app/lib/overlay/single-flight-cache'

test('SingleFlightCache coalesces 100 concurrent callers into 1 loader invocation', async () => {
  const cache = new SingleFlightCache<string>({ maxEntries: 16, ttlMs: 60_000 })
  let calls = 0

  const loader = async () => {
    calls += 1
    await new Promise((resolve) => setTimeout(resolve, 15))
    return `result-${calls}`
  }

  const results = await Promise.all(
    Array.from({ length: 100 }, () => cache.getOrLoad('top:all:0', '1:1', loader))
  )

  assert.equal(calls, 1)
  assert.ok(results.every((value) => value === 'result-1'))

  // Subsequent hit at same epoch serves from cache with zero additional loads.
  const cached = await cache.getOrLoad('top:all:0', '1:1', loader)
  assert.equal(cached, 'result-1')
  assert.equal(calls, 1)

  // Epoch bump triggers exactly 1 coalesced reload across 50 concurrent callers.
  const reloaded = await Promise.all(
    Array.from({ length: 50 }, () => cache.getOrLoad('top:all:0', '1:2', loader))
  )
  assert.equal(calls, 2)
  assert.ok(reloaded.every((value) => value === 'result-2'))
})

test('SingleFlightCache enforces bounded LRU maxEntries', async () => {
  const cache = new SingleFlightCache<number>({ maxEntries: 3, ttlMs: 60_000 })

  await cache.getOrLoad('a', '1', async () => 1)
  await cache.getOrLoad('b', '1', async () => 2)
  await cache.getOrLoad('c', '1', async () => 3)
  assert.equal(cache.size, 3)

  // Access 'a' so 'b' becomes least-recently used.
  await cache.getOrLoad('a', '1', async () => 999)
  await cache.getOrLoad('d', '1', async () => 4)
  assert.equal(cache.size, 3)

  // 'b' was evicted, so loading it runs the loader again.
  let bLoaded = false
  const bVal = await cache.getOrLoad('b', '1', async () => {
    bLoaded = true
    return 20
  })
  assert.equal(bLoaded, true)
  assert.equal(bVal, 20)
})

test('setBoundedMapEntry evicts oldest key when at capacity', () => {
  const map = new Map<string, number>()
  setBoundedMapEntry(map, 'k1', 1, 2)
  setBoundedMapEntry(map, 'k2', 2, 2)
  setBoundedMapEntry(map, 'k3', 3, 2)

  assert.equal(map.size, 2)
  assert.equal(map.has('k1'), false)
  assert.equal(map.get('k2'), 2)
  assert.equal(map.get('k3'), 3)
})
