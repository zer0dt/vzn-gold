import {
  getMinterLeaseState,
  normalizeMinterKey,
} from '@/app/lib/overlay/minter-lease'

export type MinterCandidate = {
  txid: string
  outputIndex: number
  amount: bigint
}

/**
 * Candidates whose remaining supply is at least 75% (3/4) of the tier's largest
 * branch are treated as the same halving depth / supply tier. A 50/50 split
 * drops child supply to ~50%, so children cleanly land in the next tier while
 * sibling branches at the same depth stay grouped and shuffled together.
 */
const TIER_RATIO_NUMERATOR = BigInt(3)
const TIER_RATIO_DENOMINATOR = BigInt(4)

function shuffleInPlace<T>(items: T[], random: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    const tmp = items[i]
    items[i] = items[j]
    items[j] = tmp
  }
  return items
}

/**
 * Group descending-sorted candidates into supply tiers and Fisher-Yates shuffle
 * within each tier so selection is breadth-first across the fractal tree while
 * still spreading concurrent minters randomly across sibling branches.
 */
export function tieredShuffleCandidates(
  sortedDescending: MinterCandidate[],
  random: () => number = Math.random
): MinterCandidate[] {
  if (sortedDescending.length <= 1) {
    return [...sortedDescending]
  }

  const ordered: MinterCandidate[] = []
  let tierStart = 0

  while (tierStart < sortedDescending.length) {
    const anchorAmount = sortedDescending[tierStart].amount
    let tierEnd = tierStart + 1

    while (
      tierEnd < sortedDescending.length &&
      sortedDescending[tierEnd].amount * TIER_RATIO_DENOMINATOR >=
        anchorAmount * TIER_RATIO_NUMERATOR
    ) {
      tierEnd += 1
    }

    const tier = sortedDescending.slice(tierStart, tierEnd)
    ordered.push(...shuffleInPlace(tier, random))
    tierStart = tierEnd
  }

  return ordered
}

/**
 * Partition amount-sorted candidates into unleased vs leased-fallback pools,
 * exclude tombstoned spent branches, and apply breadth-first tiered shuffling
 * so consecutive mints spread across the largest live branches before going
 * deeper down any single branch.
 */
export function buildSelectionOrder(
  candidates: MinterCandidate[],
  options?: { random?: () => number; now?: number }
): {
  primary: MinterCandidate[]
  leasedFallback: MinterCandidate[]
} {
  const random = options?.random ?? Math.random
  const now = options?.now ?? Date.now()
  const available: MinterCandidate[] = []
  const leasedFallback: MinterCandidate[] = []

  for (const candidate of candidates) {
    const key = normalizeMinterKey(candidate.txid, candidate.outputIndex)
    const state = getMinterLeaseState(key, now)
    if (state === 'spent') {
      continue
    }
    if (state === 'leased') {
      leasedFallback.push(candidate)
      continue
    }
    available.push(candidate)
  }

  return {
    primary: tieredShuffleCandidates(available, random),
    leasedFallback: tieredShuffleCandidates(leasedFallback, random),
  }
}
