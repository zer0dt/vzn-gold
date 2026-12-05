'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  applyOptimisticNetworkStatsDelta,
  fetchNetworkStats,
  getCachedNetworkStats,
  subscribeNetworkStats,
  type NetworkStats,
} from '@/app/lib/network-stats-client'
import { getMinterHeadSnapshot, useMinterStream } from '@/app/hooks/useMinterStream'

export function useNetworkStats(options?: { enabled?: boolean; refreshOnMount?: boolean }) {
  const enabled = options?.enabled ?? true
  const refreshOnMount = options?.refreshOnMount ?? false

  const { head, resolved: headResolved, pollNow: pollMinterHead } = useMinterStream({ enabled })

  const [data, setData] = useState<NetworkStats | null>(() =>
    enabled && !refreshOnMount ? getCachedNetworkStats(head) : null
  )
  const [isLoading, setIsLoading] = useState(() => enabled && data === null)
  const [error, setError] = useState<Error | null>(null)

  const dataRef = useRef<NetworkStats | null>(data)
  const refreshOnMountConsumedRef = useRef(false)

  useEffect(() => {
    dataRef.current = data
  }, [data])

  useEffect(() => {
    if (!enabled) return
    return subscribeNetworkStats((next) => {
      setData(next)
      setError(null)
    })
  }, [enabled])

  useEffect(() => {
    if (!enabled) {
      setIsLoading(false)
      return
    }

    if (!headResolved && !refreshOnMount) {
      if (dataRef.current === null) {
        setIsLoading(true)
      }
      return
    }

    let cancelled = false
    const shouldForceRefresh = refreshOnMount && !refreshOnMountConsumedRef.current
    refreshOnMountConsumedRef.current = true

    const cached = shouldForceRefresh ? null : getCachedNetworkStats(head)
    if (cached) {
      setData(cached)
      setIsLoading(false)
      setError(null)
      return
    }

    if (dataRef.current === null) {
      setIsLoading(true)
    }

    fetchNetworkStats({
      refresh: shouldForceRefresh,
      version: head,
    })
      .then((d) => {
        if (!cancelled) {
          setData(d)
          setError(null)
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e : new Error(String(e)))
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [enabled, refreshOnMount, head, headResolved])

  const refetch = useCallback(
    async (opts?: { refresh?: boolean; silent?: boolean }) => {
      if (!opts?.silent) {
        setIsLoading(true)
      }
      setError(null)
      try {
        const previousHead = getMinterHeadSnapshot().head
        const forceRefresh = opts?.refresh === true
        const latestHead = forceRefresh
          ? await pollMinterHead({ refresh: true })
          : await pollMinterHead()

        // If the overlay head moved, fetching `/api/network-stats?v=<latestHead>` gets fresh
        // data and warms CloudFront for every viewer on that head. If the head did not move
        // and the user explicitly requested a refresh, force `?refresh=1` to bust server cache.
        const headMoved = Boolean(latestHead && latestHead !== previousHead)
        const d = await fetchNetworkStats({
          refresh: forceRefresh && !headMoved,
          version: latestHead,
        })
        setData(d)
      } catch (e) {
        setError(e instanceof Error ? e : new Error(String(e)))
      } finally {
        if (!opts?.silent) {
          setIsLoading(false)
        }
      }
    },
    [pollMinterHead]
  )

  const applyMintedDelta = useCallback((amount: number) => {
    if (!Number.isFinite(amount) || amount <= 0) return
    if (applyOptimisticNetworkStatsDelta(amount)) return

    setData((current) => {
      if (!current) return current
      const mintedTokens = Math.min(current.totalTokens, current.mintedTokens + amount)
      const remainingTokens = Math.max(current.totalTokens - mintedTokens, 0)
      return {
        ...current,
        mintedTokens,
        remainingTokens,
        mintedPercentage:
          current.totalTokens > 0
            ? Number(((mintedTokens / current.totalTokens) * 100).toFixed(4))
            : 0,
      }
    })
  }, [])

  return { data, isLoading, error, refetch, applyMintedDelta }
}
