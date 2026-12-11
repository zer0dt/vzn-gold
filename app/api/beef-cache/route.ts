import { revalidateTag } from 'next/cache'
import { bumpOverlayCacheEpoch } from '@/app/lib/overlay/cache-epoch'
import { markMinterSpent, normalizeMinterKey } from '@/app/lib/overlay/minter-lease'
import { NextResponse } from 'next/server'

import {
  beefBytesToHex,
  buildCachedBeefFromRawTx,
  getCachedBeefByTxid,
  getLatestContractTipRawTx,
  prepareFundingParents,
  persistBroadcastTransaction,
  seedOverlayBsv21ParentBeefCache,
  type PreparedFundingParent,
} from '@/app/lib/beef-cache'
import {
  broadcastBeefDirectToArc,
  DirectArcBroadcastError,
} from '@/app/lib/direct-arc-broadcast'
import {
  getAuthenticatedUserId,
  LockLikeSubmitError,
  persistLockLikeForCurrentUser,
  type SubmitLockLikeRequest,
} from '@/app/lib/lock-like-submit'
import { submitBeefToOverlay } from '@/app/lib/overlay-submit'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const txid = searchParams.get('txid')?.trim()
  const originId = searchParams.get('originId')?.trim()

  if (!txid && !originId) {
    return NextResponse.json({ error: 'Missing txid or originId' }, { status: 400 })
  }

  if (txid && originId) {
    return NextResponse.json({ error: 'Provide either txid or originId, not both' }, { status: 400 })
  }

  try {

    if (originId) {
      const data = await getLatestContractTipRawTx(originId)
      return NextResponse.json(data)
    }

    const data = await getCachedBeefByTxid(txid as string)
    return NextResponse.json(data)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const {
      rawtx,
      knownTxids,
      originId,
      selectedMinterTxid,
      contractInputTxid,
      overlayBsv21Parents,
      fundingParentTxids,
      fundingParents,
      overlayParentBeefBase64,
      responseFormat,
      submitOverlay,
      broadcastArc,
      includeBeef,
      topics,
      likeSubmit,
    } = await request.json()

    if (!rawtx && Array.isArray(fundingParentTxids)) {
      const parsedFundingParentTxids = fundingParentTxids
        .filter((txid): txid is string => typeof txid === 'string')
        .map((txid) => txid.trim())
        .filter((txid) => txid.length > 0)
      const data = await prepareFundingParents(parsedFundingParentTxids)
      return NextResponse.json(data)
    }

    if (!rawtx || typeof rawtx !== 'string') {
      return NextResponse.json({ error: 'Missing rawtx' }, { status: 400 })
    }

    const parsedKnownTxids = Array.isArray(knownTxids)
      ? knownTxids
          .filter((txid): txid is string => typeof txid === 'string')
          .map((txid) => txid.trim())
          .filter((txid) => txid.length > 0)
      : []
    const overlayBsv21Parent =
      typeof originId === 'string' &&
      (typeof selectedMinterTxid === 'string' || typeof contractInputTxid === 'string')
        ? {
            originId: originId.trim(),
            txid:
              typeof selectedMinterTxid === 'string'
                ? selectedMinterTxid.trim()
                : contractInputTxid.trim(),
          }
        : undefined
    const parsedOverlayBsv21Parents = Array.isArray(overlayBsv21Parents)
      ? overlayBsv21Parents
          .map((parent): { originId: string; txid: string } | null => {
            if (!parent || typeof parent !== 'object') return null
            const value = parent as Record<string, unknown>
            if (typeof value.originId !== 'string' || typeof value.txid !== 'string') return null
            const originId = value.originId.trim()
            const txid = value.txid.trim()
            if (!originId || !/^[0-9a-f]{64}$/i.test(txid)) return null
            return { originId, txid }
          })
          .filter((parent): parent is { originId: string; txid: string } => parent !== null)
          .slice(0, 250)
      : []
    const parsedFundingParents: PreparedFundingParent[] = Array.isArray(fundingParents)
      ? fundingParents
          .map((parent): PreparedFundingParent | null => {
            if (!parent || typeof parent !== 'object') return null
            const value = parent as Record<string, unknown>
            if (typeof value.txid !== 'string' || typeof value.rawtx !== 'string') return null
            return {
              txid: value.txid.trim(),
              rawtx: value.rawtx.trim(),
              merklePathHex:
                typeof value.merklePathHex === 'string'
                  ? value.merklePathHex.trim()
                  : null,
            }
          })
          .filter((parent): parent is PreparedFundingParent => parent !== null)
      : []

    const parsedOverlayParentBeefBase64 =
      typeof overlayParentBeefBase64 === 'string' ? overlayParentBeefBase64.trim() : undefined

    const wantsLikePersist = Boolean(likeSubmit && typeof likeSubmit === 'object')
    // Overlap the session lookup with BEEF assembly and the overlay submit. The
    // result is awaited at the same point as before, so failure behaviour is unchanged.
    const userIdPromise = wantsLikePersist ? getAuthenticatedUserId() : null
    void userIdPromise?.catch(() => {})

    const tBuild0 = Date.now()
    const data = await buildCachedBeefFromRawTx(rawtx, {
      knownTxids: parsedKnownTxids,
      overlayBsv21Parent,
      overlayBsv21Parents: parsedOverlayBsv21Parents,
      overlayParentBeefBase64: parsedOverlayParentBeefBase64,
      fundingParents: parsedFundingParents,
    })
    const buildBeefMs = Date.now() - tBuild0

    if (submitOverlay === true) {
      const overlayTopic =
        typeof originId === 'string' && originId.trim().length > 0 ? `tm_${originId.trim()}` : undefined
      const tSubmit0 = Date.now()
      const submitResult = await submitBeefToOverlay(
        { bytes: data.beefBytes, txid: data.txid },
        topics ?? overlayTopic
      )
      const overlaySubmitMs = Date.now() - tSubmit0
      const timings = {
        ...data.timings,
        buildBeefMs,
        overlaySubmitMs,
      }

      console.log('[beef-cache] built and submitted broadcast beef', {
        txid: submitResult.txid,
        overlayStatus: submitResult.status,
        overlayOk: submitResult.ok,
        topics: submitResult.topics,
        beefByteLength: data.beefBytes.length,
        timings,
      })

      const likeInputVout =
        wantsLikePersist &&
        typeof (likeSubmit as SubmitLockLikeRequest).contractInputVout === 'number' &&
        Number.isInteger((likeSubmit as SubmitLockLikeRequest).contractInputVout)
          ? ((likeSubmit as SubmitLockLikeRequest).contractInputVout as number)
          : null
      const spentMinterKey =
        overlayBsv21Parent && likeInputVout !== null && likeInputVout >= 0
          ? normalizeMinterKey(overlayBsv21Parent.txid, likeInputVout)
          : null

      if (!submitResult.ok) {
        if (spentMinterKey) {
          const overlayText =
            typeof submitResult.overlay === 'string'
              ? submitResult.overlay
              : JSON.stringify(submitResult.overlay ?? '')
          if (
            submitResult.status === 409 ||
            /UTXO_SPENT|DOUBLE_SPEND|already spent|Duplicate transaction/i.test(overlayText)
          ) {
            markMinterSpent(spentMinterKey)
          }
        }
        return NextResponse.json(
          {
            error: 'Overlay submit failed',
            txid: submitResult.txid,
            topics: submitResult.topics,
            overlay: submitResult.overlay,
            timings,
          },
          { status: submitResult.status }
        )
      }

      if (spentMinterKey) {
        markMinterSpent(spentMinterKey)
      }

      // Write-through seed parent BEEF cache for this newly admitted mint tx so the next
      // mint spending any of its successor minter outputs gets a 0ms in-memory hit.
      const admittedOriginId =
        overlayBsv21Parent?.originId ??
        (typeof originId === 'string' ? originId.trim() : '')
      if (admittedOriginId && data.beefBytes.length > 0) {
        seedOverlayBsv21ParentBeefCache(
          { originId: admittedOriginId, txid: submitResult.txid },
          data.beefBytes
        )
      }

      // Immediately clear per-instance lock-like snapshot and trigger Next.js cache revalidation
      // so newly admitted lock-likes reflect in TOP / NEW feeds right away.
      bumpOverlayCacheEpoch('locks')
      revalidateTag('lock-likes', { expire: 0 })
      revalidateTag('top-feed', { expire: 0 })
      revalidateTag('network-stats', { expire: 0 })

      if (wantsLikePersist) {
        const tLikePersist0 = Date.now()
        try {
          const persistedLike = await persistLockLikeForCurrentUser(
            {
              ...(likeSubmit as SubmitLockLikeRequest),
              txid: submitResult.txid,
              rawtx,
            },
            { userId: userIdPromise ?? undefined, txidVerified: true }
          )
          const likePersistMs = Date.now() - tLikePersist0

          return NextResponse.json(
            {
              txid: submitResult.txid,
              topics: submitResult.topics,
              overlay: submitResult.overlay,
              like: persistedLike.like,
              timings: {
                ...timings,
                likePersistMs,
              },
            },
            { status: persistedLike.status === 201 ? 201 : 200 }
          )
        } catch (error) {
          const likePersistMs = Date.now() - tLikePersist0
          const message = error instanceof Error ? error.message : 'Failed to persist like'
          const status = error instanceof LockLikeSubmitError ? error.status : 500
          return NextResponse.json(
            {
              error: message,
              txid: submitResult.txid,
              topics: submitResult.topics,
              overlay: submitResult.overlay,
              overlayAccepted: true,
              timings: {
                ...timings,
                likePersistMs,
              },
            },
            { status }
          )
        }
      }

      return NextResponse.json(
        {
          txid: submitResult.txid,
          topics: submitResult.topics,
          overlay: submitResult.overlay,
          timings,
        },
        { status: 201 }
      )
    }

    if (broadcastArc === true) {
      const tArc0 = Date.now()
      const broadcast = await broadcastBeefDirectToArc(data.beefBytes)
      const arcBroadcastMs = Date.now() - tArc0
      const timings = {
        ...data.timings,
        buildBeefMs,
        arcBroadcastMs,
      }

      console.log('[beef-cache] built and broadcast direct to ARC', {
        txid: broadcast.txid,
        status: broadcast.status,
        beefByteLength: data.beefBytes.length,
        timings,
      })

      return NextResponse.json(
        {
          ...broadcast,
          ...(includeBeef === true ? { beef: beefBytesToHex(data.beefBytes) } : {}),
          timings,
        },
        { status: 201 }
      )
    }

    // Hex is only materialised for callers that actually asked for it; the broadcast paths
    // above work straight off the bytes.
    if (responseFormat === 'text' || request.headers.get('accept')?.includes('text/plain')) {
      return new Response(beefBytesToHex(data.beefBytes), {
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': 'text/plain; charset=utf-8',
        },
      })
    }

    return NextResponse.json({
      beef: beefBytesToHex(data.beefBytes),
      txid: data.txid,
      timings: data.timings,
    })
  } catch (error) {
    if (error instanceof DirectArcBroadcastError) {
      return NextResponse.json(
        {
          error: error.message,
          details: error.details,
        },
        { status: error.status }
      )
    }
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const { txid, rawtx } = await request.json()

    if (!txid || typeof txid !== 'string') {
      return NextResponse.json({ error: 'Missing txid' }, { status: 400 })
    }

    if (!rawtx || typeof rawtx !== 'string') {
      return NextResponse.json({ error: 'Missing rawtx' }, { status: 400 })
    }

    await persistBroadcastTransaction({
      txid,
      rawtx,
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
