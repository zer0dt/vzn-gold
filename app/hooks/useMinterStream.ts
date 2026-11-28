'use client'

import { useEffect, useRef } from 'react'

/**
 * Listens to `/api/overlay/minters/stream` (bsv21 SSE). Fires `onMint` when a
 * new outpoint is admitted so feeds can refetch lock-likes / network stats.
 */
export function useMinterStream(options: {
  enabled?: boolean
  onMint?: (outpoint: string) => void
}) {
  const { enabled = true, onMint } = options
  const onMintRef = useRef(onMint)
  onMintRef.current = onMint

  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return

    const source = new EventSource('/api/overlay/minters/stream')
    const handleMessage = (event: MessageEvent) => {
      const data = typeof event.data === 'string' ? event.data.trim() : ''
      if (!data) return
      onMintRef.current?.(data)
    }

    source.addEventListener('message', handleMessage)
    source.onmessage = handleMessage

    return () => {
      source.removeEventListener('message', handleMessage)
      source.close()
    }
  }, [enabled])
}
