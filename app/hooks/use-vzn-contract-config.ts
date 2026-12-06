import { useQuery } from '@tanstack/react-query'

type VznContractConfigResponse = {
  originId?: string
  sats?: number
  blocks?: number
  serviceFeeSats?: number
  platformFeeSats?: number
  creatorFeeSats?: number
  lim?: string
  remainingSym?: string
}

type StoredVznContractConfig = {
  originId: string
  sats: number
  blocks: number
  serviceFeeSats: number
  platformFeeSats: number
  creatorFeeSats: number
  lim: string | null
  tokenSymbol: string
}

const STORAGE_KEY_PREFIX = 'vzn-contract-config:'

function getStorageKey(originId: string) {
  return `${STORAGE_KEY_PREFIX}${originId}`
}

function readStoredContractConfig(originId: string): StoredVznContractConfig | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }

  try {
    const raw = window.localStorage.getItem(getStorageKey(originId))
    if (!raw) {
      return undefined
    }

    const parsed = JSON.parse(raw) as Partial<StoredVznContractConfig>
    if (
      parsed.originId === originId &&
      typeof parsed.sats === 'number' &&
      typeof parsed.blocks === 'number' &&
      typeof parsed.serviceFeeSats === 'number' &&
      typeof parsed.platformFeeSats === 'number' &&
      typeof parsed.creatorFeeSats === 'number'
    ) {
      return {
        originId,
        sats: parsed.sats,
        blocks: parsed.blocks,
        serviceFeeSats: parsed.serviceFeeSats,
        platformFeeSats: parsed.platformFeeSats,
        creatorFeeSats: parsed.creatorFeeSats,
        lim: typeof parsed.lim === 'string' && parsed.lim.trim() ? parsed.lim.trim() : null,
        tokenSymbol:
          typeof parsed.tokenSymbol === 'string' && parsed.tokenSymbol.trim()
            ? parsed.tokenSymbol.trim()
            : 'VZN',
      }
    }
  } catch {
    // Ignore malformed local cache entries.
  }

  return undefined
}

function writeStoredContractConfig(config: StoredVznContractConfig) {
  if (typeof window === 'undefined') {
    return
  }

  try {
    window.localStorage.setItem(getStorageKey(config.originId), JSON.stringify(config))
  } catch {
    // Ignore storage failures.
  }
}

async function fetchVznContractConfig(): Promise<StoredVznContractConfig> {
  const response = await fetch('/api/vzn/token-info', { cache: 'no-store' })
  if (!response.ok) {
    throw new Error('Failed to fetch VZN contract config')
  }

  const data = (await response.json()) as VznContractConfigResponse
  if (
    typeof data.originId !== 'string' ||
    typeof data.sats !== 'number' ||
    typeof data.blocks !== 'number'
  ) {
    throw new Error('VZN contract config is incomplete')
  }

  const platformFeeSats =
    typeof data.platformFeeSats === 'number' && Number.isFinite(data.platformFeeSats)
      ? data.platformFeeSats
      : 0
  const creatorFeeSats =
    typeof data.creatorFeeSats === 'number' && Number.isFinite(data.creatorFeeSats)
      ? data.creatorFeeSats
      : 0
  const serviceFeeSats =
    typeof data.serviceFeeSats === 'number' && Number.isFinite(data.serviceFeeSats)
      ? data.serviceFeeSats
      : platformFeeSats + creatorFeeSats

  const config: StoredVznContractConfig = {
    originId: data.originId,
    sats: data.sats,
    blocks: data.blocks,
    serviceFeeSats,
    platformFeeSats,
    creatorFeeSats,
    lim: typeof data.lim === 'string' && data.lim.trim() ? data.lim.trim() : null,
    tokenSymbol:
      typeof data.remainingSym === 'string' && data.remainingSym.trim()
        ? data.remainingSym.trim().replace(/^\$/, '')
        : 'VZN',
  }

  writeStoredContractConfig(config)
  return config
}

export function useVznContractConfig(enabled = true) {
  const originId = process.env.NEXT_PUBLIC_LLM21_ORIGIN_ID ?? 'unknown'
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['vzn-contract-config', originId],
    queryFn: fetchVznContractConfig,
    initialData: () => readStoredContractConfig(originId),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: 2,
  })

  return {
    originId: data?.originId ?? originId,
    contractSats: data?.sats ?? null,
    contractBlocks: data?.blocks ?? null,
    contractServiceFeeSats: data?.serviceFeeSats ?? null,
    contractPlatformFeeSats: data?.platformFeeSats ?? null,
    contractCreatorFeeSats: data?.creatorFeeSats ?? null,
    contractLim: data?.lim ?? null,
    tokenSymbol: data?.tokenSymbol ?? 'VZN',
    isLoading,
    isError,
    error,
  }
}
