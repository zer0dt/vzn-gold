'use client';

import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useWallet } from '@/app/hooks/use-wallet';
import { useAuth } from '@/app/contexts/AuthContext';

import { Loader2, ArrowLeft, Check } from 'lucide-react';
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { useToast } from '@/app/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/app/components/ui/dialog";
import dynamic from 'next/dynamic';
import { useVznContractConfig } from '@/app/hooks/use-vzn-contract-config';
import { useMinterStream } from '@/app/hooks/useMinterStream';
import {
  MAX_MINT_FUNDING_SPLIT_COUNT,
  MINT_FUNDING_INPUT_HEADROOM_SATS,
  maxMintFundingSplitCount,
  mintFundingOutputSatoshis,
} from '@/app/lib/mint-funding';

// Import the BackButton as a client component
const BackButton = dynamic(() => import('@/app/components/BackButton'), {
  loading: () => <div className="w-9 h-9"></div>
});
const ConnectBrc100View = dynamic(
  () => import('@/app/components/wallet/ConnectBrc100View'),
  { loading: () => <div className="py-6" /> }
);
const BasketTokensTab = dynamic(
  () => import('./tabs/BasketTokensTab'),
  { loading: () => <div className="py-6" /> }
);
const BasketCreatorRewardsTab = dynamic(
  () => import('./tabs/BasketCreatorRewardsTab'),
  { loading: () => <div className="h-[92px] sm:h-[100px] rounded-3xl" /> }
);
const BasketDetailsTab = dynamic(
  () => import('./tabs/BasketDetailsTab'),
  { loading: () => <div className="py-6" /> }
);

export default function BasketClient() {
  // --- Hooks ---
  const router = useRouter();
  const { user: authUser, isLoading: isAuthLoading } = useAuth();
  const { toast } = useToast();

  const {
    isWalletInitialized,
    ownerAddress,
    walletAddress,
    profileOwnerAddress,
    profilePaymentAddress,
    walletBalance,
    confirmedBalance,
    unconfirmedTxs,
    fundingUtxoCount,
    fundingOutputSummaries,
    isFetchingProfile,
    isUpdatingProfile,
    isRestoringBrc100,
    fetchProfileAddresses,
    copyToClipboard,
    calculateUSDValue,
    fetchDetailedBalance,
    isFetchingBalance,
    sendTransaction,
    prepareMintFundingOutputs,
    sweepMintFundingToDefault,
    isSending,
  } = useWallet();

  // --- State for Send BSV Dialog ---
  const [isSendDialogOpen, setIsSendDialogOpen] = useState(false);
  const [sendAmount, setSendAmount] = useState('');
  const [sendAddress, setSendAddress] = useState('');
  const [sendProgress, setSendProgress] = useState<{
    stage: 'idle' | 'calculating' | 'building' | 'broadcasting' | 'completed';
    selectedUtxos: Array<{ txid: string; vout: number; satoshis: number; script?: string }>;
    txid?: string;
    error?: string;
  }>({
    stage: 'idle',
    selectedUtxos: [],
  });

  // --- State for Prepare Mint UTXOs Dialog ---
  const [isPrepareMintDialogOpen, setIsPrepareMintDialogOpen] = useState(false);
  const [mintSplitCount, setMintSplitCount] = useState('1');
  const [prepareMintProgress, setPrepareMintProgress] = useState<{
    stage: 'idle' | 'building' | 'broadcasting' | 'completed';
    txid?: string;
  }>({ stage: 'idle' });

  // --- State for Sweep funding → default basket (BRC-100) ---
  const [isSweepDialogOpen, setIsSweepDialogOpen] = useState(false);
  const [sweepProgress, setSweepProgress] = useState<{
    stage: 'idle' | 'sweeping' | 'completed';
    txid?: string;
  }>({ stage: 'idle' });
  /** BRC-100 prepare draws from the wallet change pool (not payment-address balance). */
  const [brc100SourceBalance, setBrc100SourceBalance] = useState(0);
  const [isFetchingBrc100SourceBalance, setIsFetchingBrc100SourceBalance] = useState(false);
  const {
    contractSats,
    contractBlocks,
    contractServiceFeeSats,
    contractPlatformFeeSats,
    contractCreatorFeeSats,
    contractLim,
    tokenSymbol,
    isLoading: isContractConfigLoading,
    isError: isContractConfigError,
  } = useVznContractConfig(true);

  useEffect(() => {
    if (!isPrepareMintDialogOpen) {
      return;
    }
    let cancelled = false;
    setIsFetchingBrc100SourceBalance(true);
    void import('@/app/lib/brc100/client')
      .then(({ getBrc100DetailedBalance }) => getBrc100DetailedBalance())
      .then(({ satoshis }) => {
        if (!cancelled) setBrc100SourceBalance(satoshis);
      })
      .catch((error) => {
        console.warn('[brc100] failed to load wallet source balance:', error);
        if (!cancelled) setBrc100SourceBalance(0);
      })
      .finally(() => {
        if (!cancelled) setIsFetchingBrc100SourceBalance(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isPrepareMintDialogOpen]);

  const mintOutputSatoshis =
    typeof contractSats === 'number' &&
      contractSats > 0 &&
      typeof contractServiceFeeSats === 'number'
      ? mintFundingOutputSatoshis(contractSats, contractServiceFeeSats)
      : null;
  const formattedContractLim =
    contractLim && /^\d+$/.test(contractLim)
      ? Number(contractLim).toLocaleString()
      : contractLim;
  const prepareSourceBalance = brc100SourceBalance;
  const maxMintSplits =
    mintOutputSatoshis !== null
      ? Math.min(
        MAX_MINT_FUNDING_SPLIT_COUNT,
        maxMintFundingSplitCount(prepareSourceBalance, mintOutputSatoshis)
      )
      : 0;
  const mintReadyUtxoCount = fundingOutputSummaries.filter((output) =>
    mintOutputSatoshis !== null
      ? output.satoshis >= mintOutputSatoshis
      : !output.isChangeTag
  ).length;
  const changeUtxoCount = Math.max(0, fundingOutputSummaries.length - mintReadyUtxoCount);

  const requestedMintSplits = (() => {
    const parsed = parseInt(mintSplitCount.replace(/,/g, ''), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  })();
  const totalMintMoveSats =
    mintOutputSatoshis !== null && requestedMintSplits > 0
      ? mintOutputSatoshis * requestedMintSplits
      : 0;

  // Clamp the entered count when the affordable max becomes known.
  useEffect(() => {
    if (!isPrepareMintDialogOpen || maxMintSplits <= 0) return;
    const parsed = parseInt(mintSplitCount.replace(/,/g, ''), 10);
    if (Number.isFinite(parsed) && parsed > maxMintSplits) {
      setMintSplitCount(String(maxMintSplits));
    }
  }, [isPrepareMintDialogOpen, maxMintSplits, mintSplitCount]);

  // --- State for VZN token balance ---
  const [vznBalance, setVznBalance] = useState<number>(0);
  const [vznUtxoCount, setVznUtxoCount] = useState<number | null>(null);
  const [vznTokenAddresses, setVznTokenAddresses] = useState<string[]>([]);
  const [isFetchingVznBalance, setIsFetchingVznBalance] = useState(false);

  // --- Function to fetch VZN balance (covers both identity-0 and rotated BAP currentAddress) ---
  const fetchVznBalance = useCallback(async (opts?: { silent?: boolean }) => {
    if (!ownerAddress) return;

    const silent = opts?.silent === true;
    if (!silent) {
      setIsFetchingVznBalance(true);
    }
    try {
      let queryAddresses = [ownerAddress];
      try {
        const { getBrc100CreatorKeys } = await import('@/app/lib/brc100/creator-rewards');
        const keyMap = await getBrc100CreatorKeys();
        const derived = Array.from(keyMap.keys()).filter(Boolean);
        if (derived.length > 0) {
          queryAddresses = Array.from(new Set([ownerAddress, ...derived]));
        }
      } catch {
        // Fallback to ownerAddress alone
      }
      setVznTokenAddresses(queryAddresses);

      const response = await fetch(
        `/api/overlay/bsv21/balance?address=${encodeURIComponent(queryAddresses.join(','))}`,
        { cache: 'no-store' }
      );
      if (!response.ok) {
        throw new Error('Failed to fetch VZN balance');
      }

      const data = await response.json();
      setVznBalance(data.balance || 0);
      setVznUtxoCount(typeof data.utxoCount === 'number' ? data.utxoCount : 0);
      console.log('VZN balance updated (overlay):', data.balance, '(utxos:', data.utxoCount, ')');
    } catch (error) {
      console.error('Error fetching VZN balance:', error);
      if (!silent) {
        toast({
          variant: 'destructive',
          description: 'Failed to load VZN balance',
          duration: 2000,
        });
        setVznBalance(0);
      }
    } finally {
      if (!silent) {
        setIsFetchingVznBalance(false);
      }
    }
  }, [ownerAddress, toast]);

  useMinterStream({
    enabled: Boolean(ownerAddress),
    onMint: () => {
      void fetchVznBalance({ silent: true });
    },
  });

  // --- Effects ---

  useEffect(() => {
    if (authUser && !profileOwnerAddress && !profilePaymentAddress) {
      console.log('WalletPage: Auth user detected, fetching profile addresses...');
      fetchProfileAddresses();
    }
  }, [authUser, profileOwnerAddress, profilePaymentAddress, fetchProfileAddresses]);

  useEffect(() => {
    if (!isAuthLoading && !authUser) {
      router.replace('/login');
    }
  }, [authUser, isAuthLoading, router]);

  // Encryption dialog moved to component

  // Fetch VZN balance when owner address changes
  useEffect(() => {
    if (ownerAddress) {
      fetchVznBalance();
    }
  }, [ownerAddress, fetchVznBalance]);

  // Keep Basket balances fresh whenever the page mounts or regains focus
  useEffect(() => {
    if (!isWalletInitialized) return;
    void fetchDetailedBalance();

    const handleFocus = () => {
      if (document.visibilityState === 'visible') {
        void fetchDetailedBalance();
        void fetchVznBalance({ silent: true });
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [isWalletInitialized, fetchDetailedBalance, fetchVznBalance]);

  const handleSweepFundingToDefault = async () => {
    try {
      setSweepProgress({ stage: 'sweeping' });
      const txid = await sweepMintFundingToDefault();
      if (!txid) {
        setSweepProgress({ stage: 'idle' });
        return;
      }
      setSweepProgress({ stage: 'completed', txid });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      setIsSweepDialogOpen(false);
      setSweepProgress({ stage: 'idle' });
    } catch (error) {
      console.error('Error sweeping mint funding:', error);
      setSweepProgress({ stage: 'idle' });
      toast({
        variant: 'destructive',
        title: 'Sweep failed',
        description: `Could not sweep funding: ${(error as Error).message}`,
        duration: 3000,
      });
    }
  };

  const handlePrepareMintUtxos = async () => {
    if (mintOutputSatoshis === null) {
      toast({
        variant: 'destructive',
        description: 'Could not load contract lock amount',
        duration: 2000,
      });
      return;
    }
    if (!Number.isInteger(requestedMintSplits) || requestedMintSplits < 1) {
      toast({
        variant: 'destructive',
        description: 'Enter how many LLM UTXOs to create',
        duration: 2000,
      });
      return;
    }
    if (requestedMintSplits > maxMintSplits) {
      toast({
        variant: 'destructive',
        description: `Balance only covers ${maxMintSplits} LLM UTXO${maxMintSplits === 1 ? '' : 's'}`,
        duration: 2500,
      });
      return;
    }

    try {
      setPrepareMintProgress({ stage: 'building' });
      await new Promise((resolve) => setTimeout(resolve, 250));
      setPrepareMintProgress({ stage: 'broadcasting' });

      const txid = await prepareMintFundingOutputs(mintOutputSatoshis, requestedMintSplits);
      if (!txid) {
        setPrepareMintProgress({ stage: 'idle' });
        return;
      }

      setPrepareMintProgress({ stage: 'completed', txid });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      setIsPrepareMintDialogOpen(false);
      setMintSplitCount('1');
      setPrepareMintProgress({ stage: 'idle' });
    } catch (error) {
      console.error('Error preparing LLM funding UTXOs:', error);
      setPrepareMintProgress({ stage: 'idle' });
      toast({
        variant: 'destructive',
        title: 'Prepare failed',
        description: `Could not prepare LLM UTXOs: ${(error as Error).message}`,
        duration: 3000,
      });
    }
  };

  const handleSendBSV = async () => {
    // Reset progress
    setSendProgress({ stage: 'idle', selectedUtxos: [] });

    // Validate inputs
    if (!sendAddress.trim()) {
      toast({ variant: 'destructive', description: 'Please enter a valid address', duration: 2000 });
      return;
    }

    const amountInSats = parseInt(sendAmount.replace(/,/g, ''));
    if (isNaN(amountInSats) || amountInSats <= 0) {
      toast({ variant: 'destructive', description: 'Please enter a valid amount in sats', duration: 2000 });
      return;
    }

    if (amountInSats > walletBalance) {
      toast({ variant: 'destructive', description: 'Amount exceeds basket balance', duration: 2000 });
      return;
    }

    try {
      console.log('Sending BSV:', { amount: amountInSats, address: sendAddress });

      // Stage 1: Calculating optimal UTXOs
      setSendProgress({ stage: 'calculating', selectedUtxos: [] });

      // Fetch real UTXOs for progress display
      let selectedUtxos: Array<{ txid: string; vout: number; satoshis: number }> = [];
      try {
        const { getPaymentUTXOs } = await import('@/app/lib/wallet-payment');
        const utxos = await getPaymentUTXOs(walletAddress, amountInSats + 1000); // Add buffer for fees
        selectedUtxos = utxos.map(u => ({
          txid: u.txId,
          vout: u.outputIndex,
          satoshis: u.satoshis
        }));
        console.log('Selected UTXOs for send:', selectedUtxos);
      } catch (err) {
        console.warn('Could not fetch UTXOs for display:', err);
      }

      // Stage 2: Building transaction
      setSendProgress({
        stage: 'building',
        selectedUtxos: selectedUtxos.slice(0, 3) // Show max 3 for UI elegance
      });

      await new Promise(resolve => setTimeout(resolve, 500)); // Small delay for UX

      // Stage 3: Broadcasting
      setSendProgress(prev => ({ ...prev, stage: 'broadcasting' }));

      const txid = await sendTransaction(amountInSats, sendAddress);

      if (txid) {
        console.log('BSV sent successfully:', txid);

        // Stage 4: Completed
        setSendProgress(prev => ({ ...prev, stage: 'completed', txid }));

        // Show success for a moment before closing
        await new Promise(resolve => setTimeout(resolve, 1500));

        toast({
          description: `BSV sent successfully! TXID: ${txid.substring(0, 12)}...`,
          duration: 4000
        });

        // Close dialog and reset form
        setIsSendDialogOpen(false);
        setSendAmount('');
        setSendAddress('');
        setSendProgress({ stage: 'idle', selectedUtxos: [] });

        // Balance refresh is triggered by the wallet hook after successful send
      }

    } catch (error) {
      console.error('Error sending BSV:', error);
      setSendProgress(prev => ({
        ...prev,
        stage: 'idle',
        error: (error as Error).message
      }));
      toast({
        variant: 'destructive',
        title: 'Send Failed',
        description: `Could not send BSV: ${(error as Error).message}`,
        duration: 3000
      });
    }
  };

  // --- Render Logic ---

  if (isAuthLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-4">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400 mb-4" />
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Checking authentication…</p>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-4">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400 mb-4" />
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Redirecting to login…</p>
      </div>
    );
  }

  if (isFetchingProfile) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen p-4">
        <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400 mb-4" />
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Loading wallet details…</p>
      </div>
    );
  }

  // Wallet not initialized: reconnect or connect BRC-100
  if (!isWalletInitialized) {
    if (isRestoringBrc100) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen p-4">
          <Loader2 className="h-8 w-8 animate-spin text-amber-500 dark:text-amber-400 mb-4" />
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">
            Reconnecting BRC-100 wallet…
          </p>
        </div>
      );
    }

    return (
      <ConnectBrc100View
        onConnected={() => {
          void fetchProfileAddresses();
          void fetchDetailedBalance();
        }}
      />
    );
  }

  if (profileOwnerAddress && profilePaymentAddress) {
    const localWalletMatchesProfile =
      isWalletInitialized &&
      ownerAddress === profileOwnerAddress &&
      walletAddress === profilePaymentAddress;

    const localWalletActiveButMismatched =
      isWalletInitialized &&
      !localWalletMatchesProfile;

    // --- Debugging Logs --- 
    console.log('WalletPage State (Profile Linked):',
      {
        isWalletInitialized,
        ownerAddress,
        walletAddress,
        profileOwnerAddress,
        profilePaymentAddress,
        localWalletMatchesProfile,
        localWalletActiveButMismatched,
      }
    );
    // --- End Debugging Logs ---

    return (
      <div className="flex flex-col items-center min-h-screen md:justify-start">
        {/* Only show tabs when there's a local wallet initialized AND no wallet mismatch */}
        {isWalletInitialized && !localWalletActiveButMismatched && (
          <div className="w-full max-w-2xl lg:mt-8 mt-8 mx-auto px-4 pb-24 lg:pb-8">
            {/* Header with Back Button */}
            <div className="flex items-center justify-between gap-3 mb-6">
              <BackButton>
                <ArrowLeft className="h-5 w-5" />
              </BackButton>
              <h1 className="sr-only">Basket</h1>
            </div>

            <div className="w-full space-y-4">
              <BasketDetailsTab
                isFetchingBalance={isFetchingBalance}
                fetchDetailedBalance={fetchDetailedBalance}
                walletBalance={walletBalance}
                calculateUSDValue={calculateUSDValue}
                confirmedBalance={confirmedBalance}
                unconfirmedTxs={unconfirmedTxs}
                fundingUtxoCount={fundingUtxoCount}
                mintReadyUtxoCount={mintReadyUtxoCount}
                changeUtxoCount={changeUtxoCount}
                isUpdatingProfile={isUpdatingProfile}
                isSending={isSending}
                setIsSendDialogOpen={setIsSendDialogOpen}
                setIsPrepareMintDialogOpen={setIsPrepareMintDialogOpen}
                setIsSweepDialogOpen={setIsSweepDialogOpen}
              />

              <BasketTokensTab
                isFetchingVznBalance={isFetchingVznBalance}
                vznBalance={vznBalance}
                vznUtxoCount={vznUtxoCount}
                ownerAddress={ownerAddress}
                tokenAddresses={vznTokenAddresses}
                onTransferred={() => {
                  void fetchVznBalance();
                  void fetchDetailedBalance();
                }}
              />

              <BasketCreatorRewardsTab
                calculateUSDValue={calculateUSDValue}
                onSwept={() => {
                  void fetchDetailedBalance();
                }}
              />
            </div>
          </div>
        )}

        {/* Sweep mint funding → default basket (BRC-100) */}
        <Dialog
          open={isSweepDialogOpen}
          onOpenChange={(open) => {
            if (sweepProgress.stage === 'sweeping') return;
            setIsSweepDialogOpen(open);
            if (!open) setSweepProgress({ stage: 'idle' });
          }}
        >
          <DialogContent
            liquidGlass
            closeDisabled={sweepProgress.stage === 'sweeping'}
            onInteractOutside={(e) => {
              if (sweepProgress.stage === 'sweeping') e.preventDefault();
            }}
            onEscapeKeyDown={(e) => {
              if (sweepProgress.stage === 'sweeping') e.preventDefault();
            }}
            className="gap-0 max-w-[420px] p-0"
          >
            <div className="p-6">
              <DialogHeader className="pb-4 pr-8 text-left">
                <DialogTitle className="font-nordwand text-2xl font-bold tracking-tight">
                  Sweep to{' '}
                  <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">
                    Wallet
                  </span>
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                  Spend all prepared mint funding UTXOs and return the sats (minus
                  fee) to your BRC-100 wallet.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                    Mint funding balance
                  </p>
                  <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {walletBalance.toLocaleString()}
                    <span className="ml-1 text-[11px] font-sans font-medium text-muted-foreground">
                      sats
                    </span>
                  </p>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Your BRC-100 wallet will ask to spend the{' '}
                  <span className="font-mono">vzn mint funding</span> basket and return change to
                  your wallet.
                </p>
                {sweepProgress.stage !== 'idle' && (
                  <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-2.5 text-xs text-muted-foreground">
                    {sweepProgress.stage === 'sweeping' && (
                      <p className="flex items-center gap-2">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Building and signing sweep…
                      </p>
                    )}
                    {sweepProgress.stage === 'completed' && sweepProgress.txid && (
                      <p className="font-mono text-emerald-600 dark:text-emerald-400">
                        TXID: {sweepProgress.txid.substring(0, 12)}...
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-4 border-t border-foreground/10 dark:border-white/10">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsSweepDialogOpen(false);
                    setSweepProgress({ stage: 'idle' });
                  }}
                  disabled={sweepProgress.stage === 'sweeping'}
                  className="vzn-liquid-glass-btn flex-1 rounded-full px-6 py-3 text-sm font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-60"
                >
                  {sweepProgress.stage === 'completed' ? 'Close' : 'Cancel'}
                </button>
                {sweepProgress.stage !== 'completed' && (
                  <button
                    type="button"
                    onClick={handleSweepFundingToDefault}
                    disabled={
                      sweepProgress.stage !== 'idle' ||
                      isSending ||
                      walletBalance <= 0
                    }
                    className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active group flex-1 inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-55"
                  >
                    {sweepProgress.stage === 'idle' ? (
                      'Sweep all'
                    ) : (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Sweeping…</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Prepare mint UTXOs dialog */}
        <Dialog
          open={isPrepareMintDialogOpen}
          onOpenChange={(open) => {
            if (prepareMintProgress.stage !== 'idle' && prepareMintProgress.stage !== 'completed') {
              return;
            }
            setIsPrepareMintDialogOpen(open);
            if (!open) {
              setPrepareMintProgress({ stage: 'idle' });
            }
          }}
        >
          <DialogContent
            liquidGlass
            closeDisabled={
              prepareMintProgress.stage !== 'idle' &&
              prepareMintProgress.stage !== 'completed'
            }
            onOpenAutoFocus={(e) => {
              e.preventDefault();
            }}
            onInteractOutside={(e) => {
              if (
                prepareMintProgress.stage !== 'idle' &&
                prepareMintProgress.stage !== 'completed'
              ) {
                e.preventDefault();
              }
            }}
            onEscapeKeyDown={(e) => {
              if (
                prepareMintProgress.stage !== 'idle' &&
                prepareMintProgress.stage !== 'completed'
              ) {
                e.preventDefault();
              }
            }}
            className="gap-0 max-w-[440px] p-0"
          >
            <div className="flex max-h-[88dvh] flex-col">
              <div className="p-6 overflow-y-auto">
                <DialogHeader className="pb-4 pr-8 text-left">
                  <DialogTitle className="font-nordwand text-[17px] sm:text-xl font-bold tracking-tight whitespace-nowrap">
                    Prepare{' '}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-700 via-amber-600 to-amber-700 dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">
                      Lock Like Mint
                    </span>{' '}
                    UTXOs
                  </DialogTitle>
                  <DialogDescription className="text-sm text-muted-foreground">
                    Prepare pre-sized UTXOs for instant Lock Like Mints
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-400/10 px-3.5 py-2.5 dark:border-amber-400/30 dark:bg-amber-400/10">
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                        Per Mint UTXO
                      </p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                        {mintOutputSatoshis !== null
                          ? mintOutputSatoshis.toLocaleString()
                          : isContractConfigLoading
                            ? '…'
                            : '—'}
                        {mintOutputSatoshis !== null ? (
                          <span className="ml-1 text-[11px] font-sans font-medium text-muted-foreground">
                            sats
                          </span>
                        ) : null}
                      </p>
                    </div>
                    <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                        BRC-100 spendable
                      </p>
                      <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
                        {isFetchingBrc100SourceBalance ? (
                          '…'
                        ) : (
                          <>
                            {brc100SourceBalance.toLocaleString()}
                            <span className="ml-1 text-[11px] font-sans font-medium text-muted-foreground">
                              sats
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Live contract mint breakdown */}
                  <div className="vzn-liquid-glass-inset rounded-2xl px-3.5 py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground whitespace-nowrap">
                        Per Lock Like Mint
                      </span>
                      {formattedContractLim && (
                        <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-500/40 bg-amber-400/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-800 dark:border-amber-400/40 dark:text-amber-300">
                          +{formattedContractLim} {tokenSymbol}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-muted-foreground">
                          Lock amount
                          {contractBlocks !== null ? (
                            <span className="ml-1 text-[11px] text-muted-foreground/80">
                              ({contractBlocks.toLocaleString()} blocks)
                            </span>
                          ) : null}
                        </span>
                        <span className="font-mono tabular-nums text-foreground">
                          {contractSats !== null
                            ? `${contractSats.toLocaleString()} sats`
                            : isContractConfigLoading
                              ? '…'
                              : '—'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-muted-foreground">
                          Creator fee
                          {contractCreatorFeeSats !== null &&
                            contractSats !== null &&
                            contractSats > 0 ? (
                            <span className="ml-1 text-[11px] text-muted-foreground/80">
                              ({Number(((contractCreatorFeeSats / contractSats) * 100).toFixed(2))}%)
                            </span>
                          ) : null}
                        </span>
                        <span className="font-mono tabular-nums text-foreground">
                          {contractCreatorFeeSats !== null
                            ? `${contractCreatorFeeSats.toLocaleString()} sats`
                            : isContractConfigLoading
                              ? '…'
                              : '—'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-muted-foreground">
                          Platform fee
                          {contractPlatformFeeSats !== null &&
                            contractSats !== null &&
                            contractSats > 0 ? (
                            <span className="ml-1 text-[11px] text-muted-foreground/80">
                              ({Number(((contractPlatformFeeSats / contractSats) * 100).toFixed(2))}%)
                            </span>
                          ) : null}
                        </span>
                        <span className="font-mono tabular-nums text-foreground">
                          {contractPlatformFeeSats !== null
                            ? `${contractPlatformFeeSats.toLocaleString()} sats`
                            : isContractConfigLoading
                              ? '…'
                              : '—'}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-muted-foreground">
                          Miner fee buffer
                          <span className="ml-1 text-[11px] text-muted-foreground/80">
                            (change returned)
                          </span>
                        </span>
                        <span className="font-mono tabular-nums text-foreground">
                          {MINT_FUNDING_INPUT_HEADROOM_SATS.toLocaleString()} sats
                        </span>
                      </div>
                      {mintOutputSatoshis !== null && (
                        <div className="flex items-baseline justify-between gap-2 border-t border-foreground/10 dark:border-white/10 pt-1.5 font-medium">
                          <span className="text-foreground">UTXO size</span>
                          <span className="font-mono tabular-nums text-amber-800 dark:text-amber-300">
                            {mintOutputSatoshis.toLocaleString()} sats · ${calculateUSDValue(mintOutputSatoshis)}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {isContractConfigError && (
                    <p className="text-sm text-destructive">
                      Failed to load contract settings. Close and try again.
                    </p>
                  )}

                  <div className="space-y-2">
                    <Label
                      htmlFor="mintSplitCount"
                      className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
                    >
                      How many
                    </Label>
                    <Input
                      id="mintSplitCount"
                      inputMode="numeric"
                      placeholder="e.g. 5"
                      value={mintSplitCount}
                      onChange={(e) => {
                        const rawValue = e.target.value.replace(/[^\d]/g, '');
                        setMintSplitCount(rawValue ? parseInt(rawValue, 10).toLocaleString() : '');
                      }}
                      type="text"
                      className="vzn-liquid-glass-input h-11 rounded-2xl text-base sm:text-sm focus-visible:ring-2 focus-visible:ring-amber-400/30"
                      disabled={prepareMintProgress.stage !== 'idle' || isContractConfigLoading}
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          if (maxMintSplits > 0) {
                            setMintSplitCount(String(maxMintSplits));
                          }
                        }}
                        disabled={
                          prepareMintProgress.stage !== 'idle' ||
                          maxMintSplits <= 0
                        }
                        className="text-xs text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:hover:text-muted-foreground"
                      >
                        Use max ({maxMintSplits || '…'})
                      </button>
                    </div>
                  </div>

                  {/* Live total summary */}
                  <div className="rounded-2xl border border-amber-500/35 bg-amber-400/10 px-3.5 py-3 dark:border-amber-400/30 dark:bg-amber-400/10">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                        Total to move
                      </span>
                      {mintOutputSatoshis !== null && requestedMintSplits > 0 && (
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                          {requestedMintSplits.toLocaleString()} × {mintOutputSatoshis.toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <p className="font-mono text-lg font-bold tabular-nums text-foreground">
                        {totalMintMoveSats.toLocaleString()}
                        <span className="ml-1 text-xs font-sans font-medium text-muted-foreground">
                          sats
                        </span>
                      </p>
                      <p className="font-mono text-xs tabular-nums text-muted-foreground">
                        {(totalMintMoveSats / 1e8).toLocaleString('en-US', {
                          maximumFractionDigits: 8,
                        })}{' '}
                        BSV · ${calculateUSDValue(totalMintMoveSats)}
                      </p>
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      + small network fee from your BRC-100 wallet
                    </p>
                  </div>

                  {prepareMintProgress.stage !== 'idle' && (() => {
                    const steps = [
                      { stage: 'building', label: 'Building transaction' },
                      { stage: 'broadcasting', label: 'Authorizing' },
                      { stage: 'completed', label: 'Done' },
                    ] as const;
                    const order = ['building', 'broadcasting', 'completed'] as const;
                    const currentIndex = order.indexOf(
                      prepareMintProgress.stage as typeof order[number]
                    );
                    const isAllDone = prepareMintProgress.stage === 'completed';
                    const progressPct = isAllDone
                      ? 100
                      : Math.round(((currentIndex + 0.5) / steps.length) * 100);

                    return (
                      <div className="vzn-liquid-glass-inset rounded-2xl p-3.5 sm:p-4 space-y-2.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                            Transaction progress
                          </span>
                          <span
                            className={`font-mono text-[10px] font-semibold uppercase tracking-[0.12em] ${isAllDone
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : 'text-amber-700 dark:text-amber-300'
                              }`}
                          >
                            {isAllDone
                              ? 'Complete'
                              : `Step ${Math.max(1, currentIndex + 1)} of ${steps.length}`}
                          </span>
                        </div>

                        <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.08] dark:bg-white/[0.08]">
                          <div
                            className={`h-full rounded-full transition-all duration-500 ease-out ${isAllDone
                                ? 'bg-gradient-to-r from-emerald-500 to-emerald-400 shadow-[0_0_10px_rgba(16,185,129,0.45)]'
                                : 'bg-gradient-to-r from-amber-500 to-amber-300 shadow-[0_0_10px_rgba(245,158,11,0.45)]'
                              }`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>

                        <div className="space-y-1.5 pt-0.5">
                          {steps.map((step, stepIndex) => {
                            const isCompletedStep =
                              currentIndex > stepIndex ||
                              (isAllDone && step.stage === 'completed');
                            const isActive =
                              !isCompletedStep &&
                              prepareMintProgress.stage === step.stage;

                            return (
                              <div
                                key={step.stage}
                                className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 backdrop-blur-md transition-all duration-300 ${isActive
                                    ? 'border-amber-500/35 bg-gradient-to-r from-amber-400/[0.16] via-amber-300/[0.09] to-white/60 text-amber-900 shadow-[0_4px_14px_-6px_rgba(217,119,6,0.28),inset_0_1px_0_rgba(255,255,255,0.85)] dark:border-amber-400/30 dark:from-amber-400/[0.18] dark:via-amber-500/[0.08] dark:to-white/[0.03] dark:text-amber-200 dark:shadow-[0_4px_16px_-6px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,246,222,0.14)]'
                                    : isCompletedStep
                                      ? 'border-emerald-500/25 bg-gradient-to-r from-emerald-500/[0.12] via-emerald-400/[0.06] to-white/50 text-emerald-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:border-emerald-400/25 dark:from-emerald-500/[0.15] dark:via-emerald-400/[0.07] dark:to-white/[0.02] dark:text-emerald-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                      : 'border-foreground/[0.06] bg-white/30 text-muted-foreground/75 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-muted-foreground/60'
                                  }`}
                              >
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all ${isCompletedStep
                                      ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/20 dark:text-emerald-300'
                                      : isActive
                                        ? 'border-amber-500/45 bg-amber-400/20 text-amber-700 dark:border-amber-400/45 dark:bg-amber-400/20 dark:text-amber-300'
                                        : 'border-foreground/15 bg-foreground/[0.04] dark:border-white/15 dark:bg-white/[0.04]'
                                    }`}
                                >
                                  {isCompletedStep ? (
                                    <Check className="h-3 w-3 stroke-[2.5]" />
                                  ) : isActive ? (
                                    <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse dark:bg-amber-300" />
                                  ) : (
                                    <span className="h-1.5 w-1.5 rounded-full bg-foreground/20 dark:bg-white/20" />
                                  )}
                                </span>

                                <span className="text-sm font-medium tracking-[-0.01em]">
                                  {step.label}
                                </span>

                                {isActive && (
                                  <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-amber-700 dark:text-amber-300" />
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="px-6 py-4 border-t border-foreground/10 dark:border-white/10">
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPrepareMintDialogOpen(false);
                      setPrepareMintProgress({ stage: 'idle' });
                    }}
                    disabled={
                      prepareMintProgress.stage !== 'idle' &&
                      prepareMintProgress.stage !== 'completed'
                    }
                    className="vzn-liquid-glass-btn flex-1 rounded-full px-6 py-3 text-sm font-semibold text-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-60"
                  >
                    {prepareMintProgress.stage === 'completed' ? 'Close' : 'Cancel'}
                  </button>
                  {prepareMintProgress.stage !== 'completed' && (
                    <button
                      type="button"
                      onClick={handlePrepareMintUtxos}
                      disabled={
                        prepareMintProgress.stage !== 'idle' ||
                        isSending ||
                        isContractConfigLoading ||
                        isFetchingBrc100SourceBalance ||
                        mintOutputSatoshis === null ||
                        !Number.isInteger(requestedMintSplits) ||
                        requestedMintSplits < 1 ||
                        requestedMintSplits > maxMintSplits
                      }
                      className="vzn-liquid-glass-btn vzn-liquid-glass-btn-active group flex-1 inline-flex items-center justify-center gap-2 rounded-full px-6 py-3 text-sm font-semibold text-amber-800 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/45 disabled:pointer-events-none disabled:opacity-55"
                    >
                      <span className="relative flex items-center justify-center gap-2">
                        {prepareMintProgress.stage === 'idle' ? (
                          'Create UTXOs'
                        ) : (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Processing…</span>
                          </>
                        )}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Send BSV Dialog - Available for both tabs */}
        <Dialog open={isSendDialogOpen} onOpenChange={setIsSendDialogOpen}>
          <DialogContent
            liquidGlass
            closeDisabled={sendProgress.stage !== 'idle' && sendProgress.stage !== 'completed'}
            className="gap-0 max-w-[420px] p-0"
          >
            <div className="p-6">
              <DialogHeader className="pb-4 pr-8 text-left">
                <DialogTitle className="font-nordwand text-2xl font-bold tracking-tight">
                  Send <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#B45309] via-[#D97706] to-[#B45309] dark:from-[#FBBF24] dark:via-[#F59E0B] dark:to-[#FBBF24]">sats</span>
                </DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                  Send BSV to any address securely
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-5">
                {/* Form Fields */}
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="sendAddress" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      Recipient address
                    </Label>
                    <Input
                      id="sendAddress"
                      placeholder="Enter BSV address"
                      value={sendAddress}
                      onChange={(e) => setSendAddress(e.target.value)}
                      type="text"
                      className="vzn-liquid-glass-input h-11 rounded-2xl font-mono text-base sm:text-sm focus-visible:ring-2 focus-visible:ring-amber-400/30"
                      disabled={sendProgress.stage !== 'idle'}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="sendAmount" className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                      Amount (in sats)
                    </Label>
                    <Input
                      id="sendAmount"
                      placeholder="Enter amount in satoshis"
                      value={sendAmount}
                      onChange={(e) => {
                        const rawValue = e.target.value.replace(/[^\d]/g, '');
                        const formattedValue = rawValue ? parseInt(rawValue).toLocaleString() : '';
                        setSendAmount(formattedValue);
                      }}
                      type="text"
                      className="vzn-liquid-glass-input h-11 rounded-2xl text-base sm:text-sm focus-visible:ring-2 focus-visible:ring-amber-400/30"
                      disabled={sendProgress.stage !== 'idle'}
                    />

                    {/* Amount Info */}
                    <div className="flex justify-between items-center text-xs">
                      {sendAmount && !isNaN(parseInt(sendAmount.replace(/,/g, ''))) && parseInt(sendAmount.replace(/,/g, '')) > 0 && (
                        <span className="text-muted-foreground font-medium">
                          ≈ ${calculateUSDValue(parseInt(sendAmount.replace(/,/g, '')))} USD
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (walletBalance > 1000) {
                            const maxSendAmount = walletBalance - 1000;
                            setSendAmount(maxSendAmount.toLocaleString());
                          }
                        }}
                        disabled={sendProgress.stage !== 'idle' || walletBalance <= 1000}
                        className="text-muted-foreground hover:text-amber-600 dark:hover:text-amber-300 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:hover:text-muted-foreground"
                        title="Click to send maximum available (balance - 1000 sats mining fee)"
                      >
                        Available: {walletBalance.toLocaleString()} sats
                      </button>
                    </div>
                  </div>
                </div>

                {/* Progress Section */}
                {sendProgress.stage !== 'idle' && (
                  <div className="vzn-liquid-glass-inset rounded-2xl p-4">
                    <div className="space-y-3">
                      {/* Progress Header */}
                      <div className="flex items-center justify-between">
                        <h3 className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                          Transaction progress
                        </h3>
                        <div className="flex items-center gap-2">
                          {sendProgress.stage === 'completed' ? (
                            <div className="w-5 h-5 bg-emerald-500 rounded-full flex items-center justify-center">
                              <svg className="w-3 h-3 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                              </svg>
                            </div>
                          ) : (
                            <div className="w-5 h-5">
                              <Loader2 className="w-5 h-5 animate-spin text-amber-500" />
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Progress Steps */}
                      <div className="space-y-1.5">
                        {[
                          { stage: 'calculating', label: 'Selecting optimal UTXOs' },
                          { stage: 'building', label: 'Building transaction' },
                          { stage: 'broadcasting', label: 'Broadcasting to network' },
                          { stage: 'completed', label: 'Transaction completed' }
                        ].map((step, index) => {
                          const order = ['calculating', 'building', 'broadcasting', 'completed'];
                          const currentIndex = order.indexOf(sendProgress.stage);
                          const isCompletedStep =
                            currentIndex > index ||
                            (sendProgress.stage === 'completed' && step.stage === 'completed');
                          const isActive =
                            !isCompletedStep && sendProgress.stage === step.stage;

                          return (
                            <div
                              key={step.stage}
                              className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 backdrop-blur-md transition-all duration-300 ${isActive
                                  ? 'border-amber-500/35 bg-gradient-to-r from-amber-400/[0.16] via-amber-300/[0.09] to-white/60 text-amber-900 shadow-[0_4px_14px_-6px_rgba(217,119,6,0.28),inset_0_1px_0_rgba(255,255,255,0.85)] dark:border-amber-400/30 dark:from-amber-400/[0.18] dark:via-amber-500/[0.08] dark:to-white/[0.03] dark:text-amber-200 dark:shadow-[0_4px_16px_-6px_rgba(251,191,36,0.22),inset_0_1px_0_rgba(255,246,222,0.14)]'
                                  : isCompletedStep
                                    ? 'border-emerald-500/25 bg-gradient-to-r from-emerald-500/[0.12] via-emerald-400/[0.06] to-white/50 text-emerald-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.75)] dark:border-emerald-400/25 dark:from-emerald-500/[0.15] dark:via-emerald-400/[0.07] dark:to-white/[0.02] dark:text-emerald-200 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                                    : 'border-foreground/[0.06] bg-white/30 text-muted-foreground/75 dark:border-white/[0.06] dark:bg-white/[0.02] dark:text-muted-foreground/60'
                                }`}
                            >
                              <span
                                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all ${isCompletedStep
                                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-400/20 dark:text-emerald-300'
                                    : isActive
                                      ? 'border-amber-500/45 bg-amber-400/20 text-amber-700 dark:border-amber-400/45 dark:bg-amber-400/20 dark:text-amber-300'
                                      : 'border-foreground/15 bg-foreground/[0.04] dark:border-white/15 dark:bg-white/[0.04]'
                                  }`}
                              >
                                {isCompletedStep ? (
                                  <Check className="h-3 w-3 stroke-[2.5]" />
                                ) : isActive ? (
                                  <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse dark:bg-amber-300" />
                                ) : (
                                  <span className="h-1.5 w-1.5 rounded-full bg-foreground/20 dark:bg-white/20" />
                                )}
                              </span>
                              <span className="text-sm font-medium tracking-[-0.01em]">{step.label}</span>
                              {isActive && (
                                <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-amber-700 dark:text-amber-300" />
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* UTXO Details */}
                      {sendProgress.selectedUtxos.length > 0 && sendProgress.stage !== 'completed' && (
                        <div className="mt-4 space-y-2">
                          <h4 className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
                            Selected UTXOs
                          </h4>
                          <div className="space-y-1">
                            {sendProgress.selectedUtxos.map((utxo) => (
                              <div
                                key={`${utxo.txid}-${utxo.vout}`}
                                className="flex items-center justify-between p-2 rounded-xl border border-foreground/10 bg-white/40 dark:border-white/10 dark:bg-black/30"
                              >
                                <div className="flex items-center gap-2">
                                  <div className="w-2 h-2 bg-amber-500 rounded-full animate-pulse"></div>
                                  <span className="text-xs font-mono text-muted-foreground">
                                    {utxo.txid.substring(0, 8)}...:{utxo.vout}
                                  </span>
                                </div>
                                <span className="text-xs font-semibold text-foreground font-mono tabular-nums">
                                  {utxo.satoshis.toLocaleString()} sats
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Success Message */}
                      {sendProgress.stage === 'completed' && sendProgress.txid && (
                        <div className="mt-4 p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10">
                          <p className="text-sm font-medium text-emerald-700 dark:text-emerald-300">
                            Transaction successful! 🎉
                          </p>
                          <p className="text-xs text-emerald-600/90 dark:text-emerald-400 mt-1 font-mono">
                            TXID: {sendProgress.txid.substring(0, 12)}...
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-foreground/10 dark:border-white/10">
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsSendDialogOpen(false);
                    setSendProgress({ stage: 'idle', selectedUtxos: [] });
                  }}
                  disabled={sendProgress.stage !== 'idle' && sendProgress.stage !== 'completed'}
                  className="vzn-liquid-glass-pill flex-1 rounded-full px-6 py-3 text-sm font-medium text-foreground transition-all disabled:pointer-events-none disabled:opacity-60"
                >
                  {sendProgress.stage === 'completed' ? 'Close' : 'Cancel'}
                </button>

                {sendProgress.stage !== 'completed' && (
                  <button
                    type="button"
                    onClick={handleSendBSV}
                    disabled={
                      sendProgress.stage !== 'idle' ||
                      !sendAddress.trim() ||
                      !sendAmount ||
                      isNaN(parseInt(sendAmount.replace(/,/g, ''))) ||
                      parseInt(sendAmount.replace(/,/g, '')) <= 0 ||
                      parseInt(sendAmount.replace(/,/g, '')) > walletBalance
                    }
                    className="group relative flex-1 inline-flex items-center justify-center gap-2 overflow-hidden rounded-full bg-gradient-to-r from-amber-400 via-amber-500 to-amber-400 px-6 py-3 text-sm font-semibold text-black shadow-[0_10px_30px_-10px_rgba(245,158,11,0.55)] transition-all hover:scale-[1.01] hover:shadow-[0_14px_40px_-10px_rgba(245,158,11,0.75)] disabled:pointer-events-none disabled:opacity-60"
                  >
                    <span className="absolute inset-0 bg-gradient-to-r from-amber-300 via-amber-200 to-amber-300 opacity-0 transition-opacity group-hover:opacity-100" />
                    <span className="relative flex items-center justify-center gap-2">
                      {sendProgress.stage === 'idle' ? (
                        'Send Sats'
                      ) : (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span>Processing...</span>
                        </>
                      )}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>

      </div>
    );
  }
} 