import assert from 'node:assert/strict'
import test from 'node:test'

import {
  acquireMinterLease,
  getMinterLeaseState,
  isMinterUnavailable,
  markMinterSpent,
  normalizeMinterKey,
  normalizeMinterKeyString,
  releaseMinterLease,
  resetMinterLeaseStore,
} from '@/app/lib/overlay/minter-lease'

const TXID_A = 'a'.repeat(64)
const TXID_B = 'b'.repeat(64)

test('minter lease enforces exclusivity until TTL expiry', () => {
  resetMinterLeaseStore()
  const key = normalizeMinterKey(TXID_A, 0)
  const t0 = 1_000_000

  assert.equal(acquireMinterLease(key, 15_000, t0), true)
  assert.equal(getMinterLeaseState(key, t0 + 1_000), 'leased')
  assert.equal(isMinterUnavailable(key, t0 + 1_000), true)

  // Concurrent caller cannot acquire the same branch while leased.
  assert.equal(acquireMinterLease(key, 15_000, t0 + 5_000), false)

  // Once TTL expires, another caller can acquire it cleanly.
  assert.equal(getMinterLeaseState(key, t0 + 15_000), null)
  assert.equal(acquireMinterLease(key, 15_000, t0 + 15_000), true)
})

test('markMinterSpent tombstones branch and ignores releaseMinterLease', () => {
  resetMinterLeaseStore()
  const key = normalizeMinterKey(TXID_B, 1)
  const t0 = 2_000_000

  assert.equal(acquireMinterLease(key, 15_000, t0), true)
  markMinterSpent(key, 60_000, t0 + 500)
  assert.equal(getMinterLeaseState(key, t0 + 1_000), 'spent')

  // releaseMinterLease must not clear a spent tombstone.
  releaseMinterLease(key)
  assert.equal(getMinterLeaseState(key, t0 + 1_000), 'spent')
  assert.equal(acquireMinterLease(key, 15_000, t0 + 2_000), false)

  // Expires after spent hold TTL.
  assert.equal(getMinterLeaseState(key, t0 + 60_500), null)
})

test('normalizeMinterKeyString canonicalizes :, _, and . separators case-insensitively', () => {
  assert.equal(normalizeMinterKeyString(`${TXID_A.toUpperCase()}_0`), `${TXID_A}:0`)
  assert.equal(normalizeMinterKeyString(`${TXID_A}.1`), `${TXID_A}:1`)
  assert.equal(normalizeMinterKeyString(` ${TXID_A}:0 `), `${TXID_A}:0`)
})

test('releaseMinterLease frees an active lease immediately', () => {
  resetMinterLeaseStore()
  const key = normalizeMinterKey(TXID_A, 1)
  const t0 = 3_000_000

  assert.equal(acquireMinterLease(key, 15_000, t0), true)
  releaseMinterLease(key)
  assert.equal(getMinterLeaseState(key, t0 + 100), null)
  assert.equal(acquireMinterLease(key, 15_000, t0 + 100), true)
})
