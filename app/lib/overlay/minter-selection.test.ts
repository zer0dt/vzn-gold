import assert from 'node:assert/strict'
import test from 'node:test'
import {
  acquireMinterLease,
  markMinterSpent,
  normalizeMinterKey,
  resetMinterLeaseStore,
} from './minter-lease'
import {
  buildSelectionOrder,
  tieredShuffleCandidates,
  type MinterCandidate,
} from './minter-selection'

function makeCandidate(
  txid: string,
  outputIndex: number,
  amount: bigint
): MinterCandidate {
  return { txid, outputIndex, amount }
}

test('tieredShuffleCandidates always orders larger supply tiers before half-supply children', () => {
  const candidates: MinterCandidate[] = [
    // Tier 0 (depth 2, ~1000 each)
    makeCandidate('a1', 0, BigInt(1000)),
    makeCandidate('a2', 1, BigInt(995)),
    makeCandidate('a3', 0, BigInt(990)),
    // Tier 1 (depth 3 children after 50/50 split, ~500 each)
    makeCandidate('b1', 0, BigInt(500)),
    makeCandidate('b2', 1, BigInt(498)),
    // Tier 2 (depth 4 grandchildren, ~250 each)
    makeCandidate('c1', 0, BigInt(250)),
  ]

  // Run multiple random seeds to ensure tier boundaries are never crossed.
  let seed = 42
  const seededRandom = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }

  for (let trial = 0; trial < 20; trial += 1) {
    const ordered = tieredShuffleCandidates(candidates, seededRandom)
    const tier0 = ordered.slice(0, 3).map((c) => c.txid)
    const tier1 = ordered.slice(3, 5).map((c) => c.txid)
    const tier2 = ordered.slice(5, 6).map((c) => c.txid)

    assert.deepEqual(new Set(tier0), new Set(['a1', 'a2', 'a3']))
    assert.deepEqual(new Set(tier1), new Set(['b1', 'b2']))
    assert.deepEqual(tier2, ['c1'])
  }
})

test('consecutive leased mints exhaust top-tier branches before touching freshly split children', () => {
  resetMinterLeaseStore()

  // Start with 3 untouched depth-2 branches (~1000 each)
  let live: MinterCandidate[] = [
    makeCandidate('branch-a', 0, BigInt(1000)),
    makeCandidate('branch-b', 0, BigInt(1000)),
    makeCandidate('branch-c', 0, BigInt(1000)),
  ]

  const pickedOrder: string[] = []

  for (let step = 0; step < 4; step += 1) {
    live.sort((a, b) => (a.amount > b.amount ? -1 : a.amount < b.amount ? 1 : 0))
    const { primary } = buildSelectionOrder(live)
    assert.ok(primary.length > 0)
    const chosen = primary[0]
    pickedOrder.push(chosen.txid)

    const chosenKey = normalizeMinterKey(chosen.txid, chosen.outputIndex)
    assert.equal(acquireMinterLease(chosenKey), true)
    markMinterSpent(chosenKey)

    // Simulate the mint immediately splitting the chosen branch 50/50 into 2 fresh unleased children
    const remaining = chosen.amount - BigInt(10)
    const left = (remaining + BigInt(1)) / BigInt(2)
    const right = remaining - left
    live = live.filter((c) => c !== chosen)
    live.push(
      makeCandidate(`${chosen.txid}-child`, 0, left),
      makeCandidate(`${chosen.txid}-child`, 1, right)
    )
  }

  // First 3 mints must hit all 3 untouched depth-2 branches; only the 4th descends to a child.
  assert.deepEqual(
    new Set(pickedOrder.slice(0, 3)),
    new Set(['branch-a', 'branch-b', 'branch-c'])
  )
  assert.ok(pickedOrder[3].endsWith('-child'))
  resetMinterLeaseStore()
})

test('buildSelectionOrder excludes spent branches and puts leased branches in tiered fallback', () => {
  resetMinterLeaseStore()

  const candidates: MinterCandidate[] = [
    makeCandidate('spent-top', 0, BigInt(1000)),
    makeCandidate('leased-top', 0, BigInt(1000)),
    makeCandidate('free-top', 0, BigInt(990)),
    makeCandidate('leased-child', 0, BigInt(500)),
    makeCandidate('free-child', 0, BigInt(500)),
  ]

  markMinterSpent(normalizeMinterKey('spent-top', 0))
  acquireMinterLease(normalizeMinterKey('leased-top', 0))
  acquireMinterLease(normalizeMinterKey('leased-child', 0))

  const { primary, leasedFallback } = buildSelectionOrder(candidates)

  assert.deepEqual(
    primary.map((c) => c.txid),
    ['free-top', 'free-child']
  )
  assert.deepEqual(
    leasedFallback.map((c) => c.txid),
    ['leased-top', 'leased-child']
  )
  resetMinterLeaseStore()
})
