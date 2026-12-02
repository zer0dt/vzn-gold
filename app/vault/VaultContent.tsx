"use client";

import type { QueryClient } from "@tanstack/react-query";
import { ArrowUpDown, Loader2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/app/components/ui/button";
import { LiquidGlassCard } from "@/app/components/ui/liquid-glass-card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/app/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/app/components/ui/table";
import { useLikes } from "@/app/hooks/use-likes";
import { bananaBlocksTxUrl } from "@/app/lib/explorer";
import type {
  BatchUnlockCandidate,
  BatchUnlockProgressEvent,
} from "@/app/lib/unlockCoins";
import {
  LOCK_LIKE_MINT_LOCK_VOUT,
  unlockCoinsBatchBrc100,
} from "@/app/lib/unlockCoins";
import { cn, formatSatsAbbreviated, formatShortTxid } from "@/app/lib/utils";
import type { Like } from "@/types";
import VaultLoadingState from "./VaultLoadingState";

type ToastFn = (typeof import("@/app/hooks/use-toast"))["toast"];

type SortConfig = {
  key: "unlock_height" | "sats_amount" | "created_at" | null;
  direction: "asc" | "desc";
};

interface VaultContentProps {
  userId: string;
  blockHeight: number;
  bsvPrice: number;
  toast: ToastFn;
  queryClient: QueryClient;
}

// Helper functions
const formatSatsToUSD = (sats: number, bsvPrice: number) => {
  if (!bsvPrice) return "Loading...";
  const bsv = sats / 100_000_000;
  const usd = bsv * bsvPrice;
  return usd.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
};

type VaultUnlockPhase =
  | "idle"
  | "building_tx"
  | "cleaning_db"
  | "broadcasting"
  | "updating_db";

const VAULT_SHORT_TXID = {
  headChars: 12,
  tailChars: 6,
  fullWhenLengthAtMost: 18,
} as const;

/** Shorter txids in the vault table so columns fit without horizontal scroll. */
const VAULT_TABLE_SHORT_TXID = {
  headChars: 8,
  tailChars: 4,
  fullWhenLengthAtMost: 14,
} as const;

/** Rows visible in the vault tables before the list starts scrolling. */
const VAULT_TABLE_VISIBLE_ROWS = 14;
/** Cell `py-2` (16px) + 20px line box + 1px row border. */
const VAULT_TABLE_ROW_PX = 37;
/** `TableHead` `h-10` (40px) + 1px header border. */
const VAULT_TABLE_HEADER_PX = 41;
const VAULT_TABLE_HEIGHT_PX =
  VAULT_TABLE_HEADER_PX + VAULT_TABLE_VISIBLE_ROWS * VAULT_TABLE_ROW_PX;

function vaultUnlockPhaseCopy(
  phase: VaultUnlockPhase,
  dbRecordIndex: number,
  dbRecordTotal: number,
): { headline: string; detail: string } {
  switch (phase) {
    case "building_tx":
      return {
        headline: "Checking chain and building unlock",
        detail:
          "Verifies lock vout on-chain, signs spends, merges into one transaction.",
      };
    case "broadcasting":
      return {
        headline: "Broadcasting",
        detail: "BEEF build on the server, then ARC relay.",
      };
    case "cleaning_db":
      return {
        headline: "Refreshing vault",
        detail:
          "Mark rows already spent on-chain or remove stale rows.",
      };
    case "updating_db":
      return {
        headline:
          dbRecordTotal <= 1
            ? "Updating vault"
            : `Updating vault (${dbRecordIndex} of ${dbRecordTotal})`,
        detail: "Recording the unlock spend on your likes.",
      };
    default:
      return { headline: "Working…", detail: "" };
  }
}

export default function VaultContent({
  userId,
  blockHeight,
  bsvPrice,
  toast,
  queryClient,
}: VaultContentProps) {
  const formatSatsExact = (sats: number) =>
    `${sats.toLocaleString("en-US")} sats`;
  const formatBytes = (bytes: number) =>
    `${bytes.toLocaleString("en-US")} bytes`;
  // State
  const [sortConfig, setSortConfig] = useState<SortConfig>({
    key: null,
    direction: "asc",
  });
  const [activeView, setActiveView] = useState<"locked" | "unlockable">(
    "locked",
  );
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockableLimit, setUnlockableLimit] = useState(
    VAULT_TABLE_VISIBLE_ROWS,
  );
  const [unlockStatus, setUnlockStatus] = useState<{
    isProcessing: boolean;
    phase: VaultUnlockPhase;
    stepProgressPct: number;
    dbRecordIndex: number;
    dbRecordTotal: number;
  }>({
    isProcessing: false,
    phase: "idle",
    stepProgressPct: 0,
    dbRecordIndex: 0,
    dbRecordTotal: 0,
  });
  const [unlockComplete, setUnlockComplete] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockLogs, setUnlockLogs] = useState<string[]>([]);
  const [unlockSummary, setUnlockSummary] = useState<{
    updated: number;
    total: number;
  } | null>(null);
  const [unlockBroadcastTxid, setUnlockBroadcastTxid] = useState<string | null>(
    null,
  );

  const resetUnlockWizard = () => {
    setUnlockError(null);
    setUnlockLogs([]);
    setUnlockSummary(null);
    setUnlockComplete(false);
    setUnlockBroadcastTxid(null);
    setUnlockStatus({
      isProcessing: false,
      phase: "idle",
      stepProgressPct: 0,
      dbRecordIndex: 0,
      dbRecordTotal: 0,
    });
  };

  // Fetch vault locks from the overlay index
  const {
    data: activeLikesData,
    isLoading: isLoadingActive,
    error: activeError,
    refetch: refetchActive,
  } = useLikes({
    userId,
    tab: "active",
    blockHeight,
    enabled: !!userId && blockHeight > 0,
  });

  const {
    data: unlockableLikesData,
    isLoading: isLoadingUnlockable,
    error: unlockableError,
    refetch: refetchUnlockable,
  } = useLikes({
    userId,
    tab: "unlockable",
    blockHeight,
    enabled: !!userId && blockHeight > 0,
  });

  // Process the likes data
  const stillLockedLikes = useMemo(
    () => activeLikesData?.likes || [],
    [activeLikesData?.likes],
  );
  const unlockableLikes = useMemo(
    () => unlockableLikesData?.likes || [],
    [unlockableLikesData?.likes],
  );

  // Prefer API totals so summary cards remain correct if rows are paginated.
  const totalLockedCount =
    activeLikesData?.totalCount ?? stillLockedLikes.length;
  const totalLockedSats =
    activeLikesData?.totalSatsLocked ??
    stillLockedLikes.reduce((sum, like) => sum + like.sats_amount, 0);
  const unlockableCount =
    unlockableLikesData?.totalCount ?? unlockableLikes.length;
  const unlockableSats =
    unlockableLikesData?.totalSatsLocked ??
    unlockableLikes.reduce((sum, like) => sum + like.sats_amount, 0);

  const getBlocksUntilUnlock = (unlockHeight: number) => {
    return Math.max(0, unlockHeight - (blockHeight || 0));
  };

  const handleSort = (key: "unlock_height" | "sats_amount" | "created_at") => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === "asc" ? "desc" : "asc",
    }));
  };

  const getSortedLikes = (
    likes: Like[],
    defaultSort?: {
      key: "unlock_height" | "sats_amount" | "created_at";
      direction: "asc" | "desc";
    },
  ) => {
    const config = sortConfig.key ? sortConfig : defaultSort;
    if (!config) return likes;

    return [...likes].sort((a, b) => {
      let aVal: number;
      let bVal: number;

      switch (config.key) {
        case "unlock_height":
          aVal = a.unlock_height;
          bVal = b.unlock_height;
          break;
        case "sats_amount":
          aVal = a.sats_amount;
          bVal = b.sats_amount;
          break;
        case "created_at":
          aVal = new Date(a.created_at).getTime();
          bVal = new Date(b.created_at).getTime();
          break;
        default:
          return 0;
      }

      if (config.direction === "asc") {
        return aVal - bVal;
      } else {
        return bVal - aVal;
      }
    });
  };

  const runAutomaticVaultUnlock = async () => {
    if (isUnlocking) return;

    const addLog = (msg: string) => {
      setUnlockLogs((prev) => [...prev, msg]);
    };

    const receiveAddress = window.sessionStorage.getItem("walletAddress");
    if (!receiveAddress) {
      setUnlockError(
        "BRC-100 funding address missing. Reconnect your wallet and try again.",
      );
      return;
    }

    const likesSnapshot = unlockableLikes;
    const n = likesSnapshot.length;
    if (n === 0) {
      setUnlockError("Nothing in Ready to Unlock.");
      return;
    }

    setUnlockError(null);
    setUnlockBroadcastTxid(null);
    setIsUnlocking(true);
    setUnlockStatus({
      isProcessing: true,
      phase: "building_tx",
      stepProgressPct: 0,
      dbRecordIndex: 0,
      dbRecordTotal: n,
    });

    let reconcileSpent = 0;

    try {
      console.log(`[VAULT] Automatic unlock for ${n} likes`);
      // contract_output_vout identifies the continuing minter output, not the
      // parallel contract's gated lock. Vault unlocks always spend vout 2.
      const unlockCandidates: BatchUnlockCandidate[] = likesSnapshot.map(
        (like) => ({
          txid: like.txid,
        }),
      );
      addLog(
        `Starting: ${n} row(s), parallel lock vout ${LOCK_LIKE_MINT_LOCK_VOUT} (spent checked on-chain).`,
      );
      addLog(`Signing via BRC-100 mint-funding key; receive → funding basket`);
      const allTxids = unlockCandidates.map((candidate) => candidate.txid);
      addLog(
        `Fetching ${allTxids.length} source transaction${allTxids.length === 1 ? "" : "s"}…`,
      );

      const handleBuildProgress = (event: BatchUnlockProgressEvent) => {
        if (event.phase === "fetch_complete") {
          setUnlockStatus((prev) => ({
            ...prev,
            stepProgressPct: Math.max(
              prev.stepProgressPct,
              Math.round(
                (event.fetchedTxids / Math.max(event.totalTxids, 1)) * 35,
              ),
            ),
          }));
          addLog(
            `Fetched WOC chunk ${event.chunkIndex}/${event.chunkCount} (${event.fetchedTxids}/${event.totalTxids} txids).`,
          );
          return;
        }

        if (event.phase === "spent_check_complete") {
          setUnlockStatus((prev) => ({
            ...prev,
            stepProgressPct: Math.max(
              prev.stepProgressPct,
              35 +
                Math.round(
                  (event.checkedOutpoints /
                    Math.max(event.totalOutpoints, 1)) *
                    20,
                ),
            ),
          }));
          addLog(
            `Checked vout ${event.vout ?? LOCK_LIKE_MINT_LOCK_VOUT} spend status ${event.chunkIndex}/${event.chunkCount} (${event.checkedOutpoints}/${event.totalOutpoints}).`,
          );
          return;
        }

        if (event.phase === "inputs_ready") {
          setUnlockStatus((prev) => ({
            ...prev,
            stepProgressPct: Math.max(prev.stepProgressPct, 58),
          }));
          addLog(
            `Prepared ${event.validInputs} input${event.validInputs === 1 ? "" : "s"}; skipped ${event.skippedCount}.`,
          );
          return;
        }

        if (event.phase === "signing_progress") {
          setUnlockStatus((prev) => ({
            ...prev,
            stepProgressPct: Math.max(
              prev.stepProgressPct,
              58 +
                Math.round(
                  (event.signedInputs / Math.max(event.inputCount, 1)) * 12,
                ),
            ),
          }));
          addLog(
            `Signed ${event.signedInputs}/${event.inputCount} input${event.inputCount === 1 ? "" : "s"}.`,
          );
        }
      };

      const { rawtx, details } = await unlockCoinsBatchBrc100(
        unlockCandidates,
        handleBuildProgress,
      );

      addLog(
        `Tx details: ${details.fetchedTxDetails}/${details.requestedTxids}; ${details.inputCount} spendable input${details.inputCount === 1 ? "" : "s"}.`,
      );
      if (details.unconfirmedTxids.length > 0) {
        addLog(
          `Skipped ${details.unconfirmedTxids.length} unconfirmed: ${details.unconfirmedTxids.map((txid: string) => formatShortTxid(txid, VAULT_SHORT_TXID)).join(", ")}`,
        );
      }
      if (details.missingTxids.length > 0) {
        addLog(
          `Skipped ${details.missingTxids.length} not found: ${details.missingTxids.map((txid: string) => formatShortTxid(txid, VAULT_SHORT_TXID)).join(", ")}`,
        );
      }
      if (details.spentTxids.length > 0) {
        addLog(
          `Already spent on-chain: ${details.spentTxids.map((txid: string) => formatShortTxid(txid, VAULT_SHORT_TXID)).join(", ")}`,
        );
      }
      if (details.unknownOutpointTxids.length > 0) {
        addLog(
          `Unknown outpoint: ${details.unknownOutpointTxids.map((txid: string) => formatShortTxid(txid, VAULT_SHORT_TXID)).join(", ")}`,
        );
      }
      if (details.skippedTxids.length > 0) {
        const remainingSkippedTxids = details.skippedTxids.filter((txid) => {
          return (
            !details.missingTxids.includes(txid) &&
            !details.unconfirmedTxids.includes(txid) &&
            !details.spentTxids.includes(txid) &&
            !details.unknownOutpointTxids.includes(txid)
          );
        });
        if (remainingSkippedTxids.length > 0) {
          addLog(
            `Invalid unlock scripts: ${remainingSkippedTxids.map((txid: string) => formatShortTxid(txid, VAULT_SHORT_TXID)).join(", ")}`,
          );
        }
      }

      if (rawtx && details.inputCount > 0) {
        addLog(
          `Built ${formatShortTxid(details.txid, VAULT_SHORT_TXID)} (${details.inputCount} in, fee ${formatSatsExact(details.feeSatoshis)}).`,
        );
      }

      const spentForDb = details.spentRows
        .map((row) => ({
          txid: row.txid.trim(),
          spent_txid: row.spentTxid.trim(),
        }))
        .filter(
          (row) =>
            row.txid.length === 64 &&
            row.spent_txid.length === 64 &&
            row.txid.toLowerCase() !== row.spent_txid.toLowerCase(),
        );

      if (spentForDb.length > 0) {
        setUnlockStatus((prev) => ({
          ...prev,
          phase: "cleaning_db",
          stepProgressPct: Math.max(prev.stepProgressPct, 72),
        }));
        reconcileSpent = spentForDb.length;
        addLog(
          `Already spent on-chain: ${spentForDb.map((row) => formatShortTxid(row.txid, VAULT_SHORT_TXID)).join(", ")}`,
        );
        await refetchActive();
        await refetchUnlockable();
        queryClient.invalidateQueries({ queryKey: ["likes"] });
      } else if (details.spentRows.length > 0) {
        addLog(
          "Skipping: no valid spent_txid distinct from like txid after chain verification.",
        );
      } else {
        addLog("No prior on-chain spends among selected rows.");
      }

      if (!rawtx || details.inputCount === 0) {
        const didReconcile = spentForDb.length > 0;
        if (didReconcile) {
          setUnlockSummary({
            updated: reconcileSpent,
            total: spentForDb.length,
          });
          setUnlockComplete(true);
          await refetchActive();
          await refetchUnlockable();
          queryClient.invalidateQueries({ queryKey: ["likes"] });
          toast({
            title: "Vault updated",
            description:
              "Lock outputs were already spent on-chain.",
          });
        } else {
          throw new Error("No valid unlockable inputs found");
        }
        return;
      }

      setUnlockStatus((prev) => ({
        ...prev,
        phase: "broadcasting",
        stepProgressPct: 78,
      }));
      addLog(
        `Broadcasting ${formatShortTxid(details.txid, VAULT_SHORT_TXID)} (${formatBytes(details.byteLength)})…`,
      );
      const knownTxids = details.includedTxids?.length
        ? details.includedTxids
        : [];
      const includedTxidSet = new Set(details.includedTxids ?? []);
      const syncedLikes = likesSnapshot.filter((like) =>
        includedTxidSet.has(like.txid.trim().toLowerCase()),
      );
      const overlayBsv21Parents = syncedLikes
        .map((like) => ({
          originId: like.contract_id.trim(),
          txid: like.txid.trim(),
        }))
        .filter((parent) => parent.originId.length > 0 && parent.txid.length === 64);
      if (overlayBsv21Parents.length > 0) {
        addLog(
          `Requesting ${overlayBsv21Parents.length} overlay parent BEEF${overlayBsv21Parents.length === 1 ? "" : "s"} before WOC fallback…`,
        );
      }
      const beefRes = await fetch("/api/beef-cache", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawtx,
          knownTxids,
          overlayBsv21Parents,
          broadcastArc: true,
        }),
      });
      if (!beefRes.ok) {
        const errBody = await beefRes.json().catch(() => ({}));
        throw new Error(
          typeof errBody.error === "string"
            ? errBody.error
            : `BEEF build or ARC broadcast failed (${beefRes.status})`,
        );
      }
      setUnlockStatus((prev) => ({ ...prev, stepProgressPct: 88 }));
      const broadcastJson = (await beefRes.json()) as {
        txid?: string;
        status?: "accepted" | "already-known";
      };
      const unlockTxid = broadcastJson.txid?.trim();
      if (!unlockTxid) {
        throw new Error("No TXID returned from ARC broadcast");
      }
      if (details.txid && details.txid !== unlockTxid) {
        addLog(
          `ARC txid ${formatShortTxid(unlockTxid, VAULT_SHORT_TXID)} (local ${formatShortTxid(details.txid, VAULT_SHORT_TXID)}).`,
        );
      } else {
        addLog(`Broadcast ok — ${formatShortTxid(unlockTxid, VAULT_SHORT_TXID)}`);
      }
      setUnlockBroadcastTxid(unlockTxid);

      if (rawtx) {
        try {
          const { finalizeBrc100Unlock } = await import(
            "@/app/lib/brc100/internalize"
          );
          const spentLockOutpoints = details.includedTxids.map(
            (txid) => `${txid}.${LOCK_LIKE_MINT_LOCK_VOUT}`,
          );
          const basketResult = await finalizeBrc100Unlock({
            rawtx,
            spentLockOutpoints,
            receiveOutputIndex: 0,
          });
          addLog(
            basketResult.internalized
              ? `BRC-100 baskets updated (${basketResult.relinquished.length} lock${basketResult.relinquished.length === 1 ? "" : "s"} dropped).`
              : "Unlock on-chain; BRC-100 basket update skipped — check /brc100.",
          );
          if (basketResult.errors.length > 0) {
            console.warn("[VAULT] BRC-100 unlock basket errors", basketResult);
          }
        } catch (basketError) {
          console.warn("[VAULT] BRC-100 unlock basket finalize failed:", basketError);
          addLog(
            "Unlock on-chain; could not update BRC-100 baskets — try /brc100 import later.",
          );
        }
      }

      const syncTotal = syncedLikes.length;
      if (syncTotal === 0) {
        throw new Error("No inputs were included in the unlock transaction.");
      }

      setUnlockStatus((prev) => ({
        ...prev,
        phase: "updating_db",
        stepProgressPct: 92,
        dbRecordTotal: syncTotal,
      }));
      addLog(`Refreshing vault for ${syncTotal} unlocked row(s)…`);

      const successfulUnlocks: string[] = syncedLikes
        .map((like) => like.txid)
        .filter(
          (txid) => txid.trim().toLowerCase() !== unlockTxid.trim().toLowerCase(),
        );

      if (successfulUnlocks.length > 0) {
        setUnlockSummary({
          updated: successfulUnlocks.length,
          total: syncTotal,
        });
        setUnlockComplete(true);
        setUnlockStatus((prev) => ({ ...prev, stepProgressPct: 100 }));
        toast({
          title: "Success",
          description: `Unlocked ${successfulUnlocks.length} transaction${successfulUnlocks.length !== 1 ? "s" : ""}`,
        });
      } else {
        setUnlockError(
          "Broadcast succeeded but no vault rows were updated. Check the log.",
        );
        toast({
          title: "Warning",
          description: "Transaction may be on-chain; vault rows not updated.",
          variant: "destructive",
        });
      }

      await refetchActive();
      await refetchUnlockable();
      queryClient.invalidateQueries({ queryKey: ["likes"] });
    } catch (error) {
      console.error("[VAULT] Unlock error:", error);
      const message =
        error instanceof Error ? error.message : "Unlock failed";
      setUnlockError(message);
      setUnlockLogs((prev) => [...prev, `Error: ${message}`]);
      toast({
        title: "Error",
        description: message,
        variant: "destructive",
      });
    } finally {
      setIsUnlocking(false);
      setUnlockStatus((prev) => ({
        ...prev,
        isProcessing: false,
        phase: "idle",
      }));
    }
  };

  const handleDone = async () => {
    setShowUnlockModal(false);
    // Refetch both active and unlockable likes to update the UI
    await refetchActive();
    await refetchUnlockable();
    // Invalidate the likes queries to ensure fresh data
    queryClient.invalidateQueries({ queryKey: ["likes"] });
    setUnlockComplete(false);
    setUnlockSummary(null);
    setUnlockBroadcastTxid(null);
  };

  const renderLikesTable = (
    likes: Like[],
    tableType: "unlockable" | "still-locked" = "unlockable",
    limit?: number,
  ) => {
    const defaultSort =
      tableType === "still-locked"
        ? { key: "unlock_height" as const, direction: "asc" as const }
        : { key: "sats_amount" as const, direction: "desc" as const };

    const sortedLikes = getSortedLikes(likes, defaultSort);
    const displayLikes = limit ? sortedLikes.slice(0, limit) : sortedLikes;

    return (
      <Table className="table-fixed w-full">
        <TableHeader>
          <TableRow className="border-foreground/10 dark:border-white/10 hover:bg-transparent">
            <TableHead className="w-[31%] text-xs sm:text-sm pl-4 pr-1.5 sm:px-4 whitespace-nowrap">
              <span className="sm:hidden">TXID</span>
              <span className="hidden sm:inline">Transaction</span>
            </TableHead>
            <TableHead className="w-[22%] text-xs sm:text-sm px-1.5 sm:px-3 whitespace-nowrap">
              Amount
            </TableHead>
            <TableHead className="w-[27%] text-xs sm:text-sm px-1.5 sm:px-3 whitespace-nowrap">
              {tableType === "still-locked" ? (
                <Button
                  variant="ghost"
                  onClick={() => handleSort("unlock_height")}
                  className="flex items-center gap-1 h-auto p-0 text-xs sm:text-sm max-w-full hover:bg-transparent hover:text-foreground whitespace-nowrap"
                >
                  <span className="truncate">Unlocks In</span>
                  <ArrowUpDown className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
                </Button>
              ) : (
                <span className="text-xs sm:text-sm">Status</span>
              )}
            </TableHead>
            <TableHead className="w-[20%] text-xs sm:text-sm pl-1.5 pr-4 sm:px-4 text-right sm:text-left whitespace-nowrap">
              <span className="sm:hidden">USD</span>
              <span className="hidden sm:inline">USD Value</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {displayLikes.map((like) => (
            <TableRow
              key={like.txid}
              className="border-foreground/10 dark:border-white/10 hover:bg-white/40 dark:hover:bg-white/5"
            >
              <TableCell className="min-w-0 pl-4 pr-1.5 sm:px-4 py-2.5 whitespace-nowrap">
                <a
                  href={bananaBlocksTxUrl(like.txid)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs sm:text-sm font-mono text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors block truncate whitespace-nowrap"
                  title={like.txid}
                >
                  <span className="sm:hidden">
                    {formatShortTxid(like.txid, { headChars: 4, tailChars: 4 })}
                  </span>
                  <span className="hidden sm:inline">
                    {formatShortTxid(like.txid, VAULT_TABLE_SHORT_TXID)}
                  </span>
                </a>
              </TableCell>
              <TableCell className="font-medium text-xs sm:text-sm px-1.5 sm:px-3 py-2.5 tabular-nums whitespace-nowrap">
                <span className="block truncate whitespace-nowrap">
                  {formatSatsAbbreviated(like.sats_amount)} sats
                </span>
              </TableCell>
              <TableCell className="text-xs sm:text-sm px-1.5 sm:px-3 py-2.5 whitespace-nowrap">
                <span className="block truncate whitespace-nowrap">
                  {tableType === "still-locked"
                    ? `${getBlocksUntilUnlock(like.unlock_height)} blocks`
                    : "Unlockable"}
                </span>
              </TableCell>
              <TableCell className="text-muted-foreground text-xs sm:text-sm pl-1.5 pr-4 sm:px-4 py-2.5 tabular-nums text-right sm:text-left whitespace-nowrap">
                <span className="block truncate whitespace-nowrap">
                  {formatSatsToUSD(like.sats_amount, bsvPrice)}
                </span>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  };

  // Show loading if data is still loading
  const isLoading = isLoadingActive || isLoadingUnlockable;
  const hasError = activeError || unlockableError;

  if (isLoading) {
    return <VaultLoadingState />;
  }

  // Show error state
  if (hasError) {
    return (
      <div className="relative">
        <div className="w-full max-w-4xl lg:my-0 mt-4 mx-auto pb-4 sm:pb-8">
          <LiquidGlassCard interactive={false} className="rounded-3xl p-8 text-center">
            <div className="text-sm text-destructive">
              Failed to load your locked likes. Please try refreshing the
              page.
            </div>
          </LiquidGlassCard>
        </div>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="w-full max-w-4xl lg:my-0 mx-auto pb-4 sm:pb-8">
        {/* Stat Cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 mb-4 sm:mb-6">
          <LiquidGlassCard
            role="button"
            tabIndex={0}
            onClick={() => setActiveView("locked")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setActiveView("locked");
              }
            }}
            className={cn(
              "rounded-3xl p-3 sm:p-5 cursor-pointer transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 hover:-translate-y-[1px]",
              activeView === "locked" &&
                "ring-1 ring-amber-500/50 dark:ring-amber-400/45",
            )}
          >
            <div className="min-h-[82px] sm:min-h-[104px] flex flex-col">
              <div className="flex-1 space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.08em] sm:tracking-[0.14em] text-muted-foreground whitespace-nowrap truncate">
                  Currently Locked ({totalLockedCount})
                </div>
                <div className="text-lg sm:text-2xl font-bold font-mono tabular-nums text-foreground whitespace-nowrap">
                  {formatSatsAbbreviated(totalLockedSats)} sats
                </div>
                <div className="text-xs sm:text-sm text-muted-foreground whitespace-nowrap">
                  {formatSatsToUSD(totalLockedSats, bsvPrice)}
                </div>
              </div>
              <div className="h-6 sm:h-8 flex items-end">
                {/* Empty space to match the other card */}
              </div>
            </div>
          </LiquidGlassCard>

          <LiquidGlassCard
            role="button"
            tabIndex={0}
            onClick={() => setActiveView("unlockable")}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                setActiveView("unlockable");
              }
            }}
            className={cn(
              "rounded-3xl p-3 sm:p-5 cursor-pointer transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 hover:-translate-y-[1px]",
              activeView === "unlockable" &&
                "ring-1 ring-amber-500/55 dark:ring-amber-400/50",
            )}
          >
            <div className="min-h-[82px] sm:min-h-[104px] flex flex-col">
              <div className="flex-1 space-y-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.08em] sm:tracking-[0.14em] text-muted-foreground whitespace-nowrap truncate">
                  Ready to Unlock ({unlockableCount})
                </div>
                <div className={cn(
                  "text-lg sm:text-2xl font-bold font-mono tabular-nums text-foreground whitespace-nowrap",
                  unlockableSats > 0 ? "text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]" : "",
                )}>
                  {formatSatsAbbreviated(unlockableSats)} sats
                </div>
                <div className="text-xs sm:text-sm text-muted-foreground whitespace-nowrap">
                  {formatSatsToUSD(unlockableSats, bsvPrice)}
                </div>
              </div>
              <div className="h-6 sm:h-8 flex items-end">
                <div
                  className={cn(
                    "w-full transition-all duration-300 ease-in-out",
                    unlockableSats > 0 && activeView === "unlockable"
                      ? "opacity-100 transform translate-y-0"
                      : "opacity-0 transform translate-y-2 pointer-events-none",
                  )}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      resetUnlockWizard();
                      setShowUnlockModal(true);
                      requestAnimationFrame(() => void runAutomaticVaultUnlock());
                    }}
                    className="group relative inline-flex w-full items-center justify-center overflow-hidden rounded-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 px-3 text-xs font-semibold text-black h-6 sm:h-8 shadow-[0_8px_20px_-10px_rgba(245,158,11,0.55)] transition-all hover:scale-[1.01] hover:shadow-[0_12px_30px_-10px_rgba(245,158,11,0.75)] whitespace-nowrap"
                  >
                    <span className="absolute inset-0 bg-gradient-to-r from-amber-300 via-amber-200 to-amber-300 opacity-0 transition-opacity group-hover:opacity-100" />
                    <span className="relative">Unlock All</span>
                  </button>
                </div>
              </div>
            </div>
          </LiquidGlassCard>
        </div>

        {/* Table Content */}
        <LiquidGlassCard interactive={false} className="w-full rounded-3xl">
          <div
            className="overflow-y-auto overflow-x-hidden"
            style={{ height: VAULT_TABLE_HEIGHT_PX }}
          >
            <div className="w-full max-w-full h-full">
              {activeView === "locked" ? (
                stillLockedLikes.length > 0 ? (
                  renderLikesTable(stillLockedLikes, "still-locked")
                ) : (
                  <div className="flex items-center justify-center h-full p-2 sm:p-4">
                    <div className="text-center text-muted-foreground text-xs sm:text-sm">
                      No likes are currently locked
                    </div>
                  </div>
                )
              ) : unlockableLikes.length > 0 ? (
                <>
                  {renderLikesTable(
                    unlockableLikes,
                    "unlockable",
                    unlockableLimit,
                  )}
                  {unlockableLikes.length > unlockableLimit && (
                    <div className="p-2 sm:p-4 border-t border-foreground/10 dark:border-white/10">
                      <Button
                        variant="outline"
                        onClick={() =>
                          setUnlockableLimit(
                            (prev) => prev + VAULT_TABLE_VISIBLE_ROWS,
                          )
                        }
                        className="vzn-liquid-glass-btn w-full rounded-full font-sans font-semibold text-xs sm:text-sm focus:ring-2 focus:ring-amber-400/45 focus:ring-offset-0 text-foreground hover:text-foreground"
                      >
                        Show More ({unlockableLikes.length - unlockableLimit}{" "}
                        remaining)
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex items-center justify-center h-full p-2 sm:p-4">
                  <div className="text-center text-muted-foreground text-xs sm:text-sm">
                    No likes are ready to unlock in your wallet
                  </div>
                </div>
              )}
            </div>
          </div>
        </LiquidGlassCard>

        {/* Unlock Status Modal */}
        <Dialog
          open={showUnlockModal}
          onOpenChange={(open) => {
            if (!open && (isUnlocking || unlockStatus.isProcessing)) return;
            setShowUnlockModal(open);
            if (!open) {
              resetUnlockWizard();
            }
          }}
        >
          <DialogContent
            liquidGlass
            closeDisabled={isUnlocking || unlockStatus.isProcessing}
            onInteractOutside={(e) => {
              if (isUnlocking || unlockStatus.isProcessing) e.preventDefault();
            }}
            onEscapeKeyDown={(e) => {
              if (isUnlocking || unlockStatus.isProcessing) e.preventDefault();
            }}
            className="gap-0 w-[calc(100%-1.5rem)] max-w-md p-0"
          >
            <div className="flex max-h-[85dvh] flex-col p-5 sm:p-6">
            <DialogHeader className="pb-3 text-center shrink-0">
              <DialogTitle className="font-nordwand text-2xl font-bold tracking-tight">
                {unlockComplete ? (
                  <>Unlock <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">complete</span></>
                ) : unlockError ? (
                  <>Unlock <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">failed</span></>
                ) : (
                  <>Unlock <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">vault</span></>
                )}
              </DialogTitle>
              {!unlockComplete && !unlockError && (
                <p className="text-xs sm:text-sm text-muted-foreground font-normal pt-1 leading-snug">
                  Checking parallel-contract lock vout {LOCK_LIKE_MINT_LOCK_VOUT}, then broadcasting if needed.
                </p>
              )}
            </DialogHeader>

            <div className="flex-1 flex flex-col min-h-0 space-y-4 py-1">
              {unlockError ? (
                <div className="text-center space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-red-500/20 via-red-500/10 to-transparent ring-1 ring-red-500/30 shadow-[0_10px_30px_-10px_rgba(239,68,68,0.35)] flex items-center justify-center">
                    <div className="text-xl font-semibold text-red-600 dark:text-red-400">!</div>
                  </div>
                  <div className="space-y-2">
                    <div className="text-base font-semibold text-red-600 dark:text-red-400">
                      Something went wrong
                    </div>
                    <div className="text-sm text-muted-foreground break-words max-w-sm mx-auto text-left">
                      {unlockError}
                    </div>
                  </div>
                </div>
              ) : !unlockComplete ? (
                <>
                  {(() => {
                    const { phase, dbRecordIndex, dbRecordTotal } =
                      unlockStatus;
                    const running = isUnlocking || unlockStatus.isProcessing;
                    const { headline, detail } = vaultUnlockPhaseCopy(
                      running ? phase : "building_tx",
                      dbRecordIndex,
                      dbRecordTotal,
                    );
                    const progressPct = Math.min(
                      100,
                      Math.round(unlockStatus.stepProgressPct),
                    );
                    return (
                      <div className="space-y-3 w-full">
                        <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-3 text-left space-y-1">
                          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                            {running ? "In progress" : "Starting…"}
                          </div>
                          <div className="text-sm sm:text-base font-semibold leading-tight text-foreground">
                            {headline}
                          </div>
                          <p className="text-xs sm:text-sm text-muted-foreground leading-snug">
                            {detail}
                          </p>
                        </div>

                        <div className="w-full space-y-1.5">
                          <div className="h-2 w-full overflow-hidden rounded-full border border-white/40 bg-foreground/10 dark:border-white/10 dark:bg-black/35">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 shadow-[0_0_12px_-2px_rgba(245,158,11,0.7)] transition-[width] duration-150"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <div className="flex justify-between gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono tabular-nums">
                              {progressPct}%
                            </span>
                            <span
                              className="truncate text-right"
                              title={unlockLogs[unlockLogs.length - 1]}
                            >
                              {unlockLogs.length > 0
                                ? unlockLogs[unlockLogs.length - 1]
                                : "Preparing…"}
                            </span>
                          </div>
                        </div>

                        {unlockBroadcastTxid ? (
                          <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-2.5 text-left">
                            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                              Unlock transaction
                            </div>
                            <a
                              href={bananaBlocksTxUrl(unlockBroadcastTxid)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-block text-xs sm:text-sm font-medium font-mono text-amber-700 dark:text-amber-300 hover:underline break-all"
                              title={unlockBroadcastTxid}
                            >
                              {unlockBroadcastTxid}
                            </a>
                          </div>
                        ) : null}
                      </div>
                    );
                  })()}

                  <div className="vzn-liquid-glass-inset w-full flex-1 min-h-[100px] max-h-[200px] overflow-auto rounded-2xl p-3 text-[10px] sm:text-xs text-left">
                    <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground mb-1.5">
                      Activity log
                    </div>
                    {unlockLogs.length === 0 ? (
                      <div className="text-muted-foreground">
                        Log lines appear as each step finishes.
                      </div>
                    ) : (
                      <ul className="space-y-1.5">
                        {unlockLogs.map((l, idx) => (
                          <li
                            key={idx}
                            className="break-words border-l-2 border-amber-400/40 pl-2"
                          >
                            {l}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-center space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-emerald-500/20 via-emerald-500/10 to-transparent ring-1 ring-emerald-500/30 shadow-[0_10px_30px_-10px_rgba(16,185,129,0.35)] flex items-center justify-center">
                    <div className="text-xl text-emerald-600 dark:text-emerald-400">
                      ✓
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
                      Success
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {!unlockBroadcastTxid && unlockSummary
                        ? `Removed or updated ${unlockSummary.updated} vault row${unlockSummary.updated === 1 ? "" : "s"}. Nothing left to unlock on-chain.`
                        : unlockSummary &&
                            unlockSummary.updated === unlockSummary.total
                          ? `All ${unlockSummary.total} transaction${unlockSummary.total === 1 ? "" : "s"} ${unlockSummary.total === 1 ? "was" : "were"} unlocked and synced.`
                          : unlockSummary
                            ? `Synced ${unlockSummary.updated} of ${unlockSummary.total} vault record${unlockSummary.total === 1 ? "" : "s"}. Open the log if any row failed.`
                            : "Your vault has been updated."}
                    </div>
                    {unlockBroadcastTxid ? (
                      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-left">
                        <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                          Unlock transaction
                        </div>
                        <a
                          href={bananaBlocksTxUrl(unlockBroadcastTxid)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-block text-sm font-medium font-mono text-emerald-700 dark:text-emerald-400 hover:underline break-all"
                          title={unlockBroadcastTxid}
                        >
                          {unlockBroadcastTxid}
                        </a>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 flex flex-col gap-2">
              {unlockError ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowUnlockModal(false);
                    setUnlockError(null);
                  }}
                  className="vzn-liquid-glass-pill w-full inline-flex items-center justify-center rounded-full px-6 py-3 text-sm font-medium text-foreground transition-all"
                >
                  Close
                </button>
              ) : unlockComplete ? (
                <button
                  type="button"
                  onClick={handleDone}
                  className="group relative inline-flex w-full items-center justify-center gap-2 overflow-hidden rounded-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 px-6 py-3 text-sm font-semibold text-black shadow-[0_10px_30px_-10px_rgba(245,158,11,0.55)] transition-all hover:scale-[1.01] hover:shadow-[0_14px_40px_-10px_rgba(245,158,11,0.75)]"
                >
                  <span className="absolute inset-0 bg-gradient-to-r from-amber-300 via-amber-200 to-amber-300 opacity-0 transition-opacity group-hover:opacity-100" />
                  <span className="relative">Done</span>
                </button>
              ) : (
                <div
                  aria-hidden
                  className="vzn-liquid-glass-inset w-full inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm text-muted-foreground"
                >
                  {isUnlocking || unlockStatus.isProcessing ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      Unlocking…
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      Starting…
                    </>
                  )}
                </div>
              )}
            </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
