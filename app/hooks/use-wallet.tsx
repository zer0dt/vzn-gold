'use client'

import type React from 'react';
import {
  createContext,
  useState,
  useEffect,
  useContext,
  useCallback,
  useMemo,
  type ReactNode,
} from 'react'
import { useToast } from '@/app/hooks/use-toast';
import { useBSVPrice } from '@/app/hooks/use-bsv-price';
import { useVznContractConfig } from '@/app/hooks/use-vzn-contract-config';
import { useAuth } from '@/app/contexts/AuthContext';
import type { WalletMode } from '@/app/lib/brc100/constants';
import { mintFundingOutputSatoshis } from '@/app/lib/mint-funding';
import { getPendingFundingOutpointKeys } from '@/app/lib/mint-prefetch';
import {
  clearBrc100Session,
  connectBrc100Wallet,
  getWalletMode,
  restoreBrc100Session,
} from '@/app/lib/brc100/client';

type ErrorWithMessage = {
    toString(): string;
};

type WalletPaymentModule = typeof import('@/app/lib/wallet-payment');

let walletPaymentPromise: Promise<WalletPaymentModule> | null = null;
const loadWalletPayment = () => {
  if (!walletPaymentPromise) {
    walletPaymentPromise = import('@/app/lib/wallet-payment');
  }
  return walletPaymentPromise;
};

let bsvSdkPromise: Promise<typeof import('@bsv/sdk')> | null = null;
const loadBsvSdk = () => {
  if (!bsvSdkPromise) {
    bsvSdkPromise = import('@bsv/sdk');
  }
  return bsvSdkPromise;
};

interface WalletState {
  isWalletInitialized: boolean;
  walletMode: WalletMode | null;
  walletAddress: string; // Current locally active wallet payment address
  ownerAddress: string;  // Current locally active wallet owner address
  profileOwnerAddress: string | null; // Owner address stored in user profile
  profilePaymentAddress: string | null; // Payment address stored in user profile
  profileUsername: string | null; // Username from profile
  profileAvatarUrl: string | null; // Avatar URL from profile
  walletBalance: number;
  confirmedBalance: number; // Spendable funding basket balance
  unconfirmedBalance: number;
  unconfirmedTxs: Array<{txid: string; value: number}>;
  fundingUtxoCount: number;
  fundingOutputSummaries: Array<{ satoshis: number; isChangeTag: boolean; outpointKey?: string }>;
  mintReadyUtxoCount: number | null;
  bsvPrice: number;
  isWalletReady: boolean; // NEW: Computed property for wallet readiness
  isLoading: boolean;
  isFetchingBalance: boolean;
  isSending: boolean;
  isConnectingBrc100: boolean;
  isRestoringBrc100: boolean;
  isFetchingProfile: boolean; // Loading state for fetching profile addresses
  isUpdatingProfile: boolean; // Loading state for updating profile addresses
}

interface WalletActions {
  logout: () => void;
  fetchBalance: () => Promise<void>;
  fetchDetailedBalance: () => Promise<void>; // NEW: Fetch confirmed and unconfirmed balance
  sendTransaction: (amount: number, address: string) => Promise<string | null>;
  prepareMintFundingOutputs: (
    outputSatoshis: number,
    count: number
  ) => Promise<string | null>;
  /** Spend `vzn mint funding` back into the wallet default basket. */
  sweepMintFundingToDefault: () => Promise<string | null>;
  copyToClipboard: (text: string) => Promise<void>;
  calculateUSDValue: (sats: number) => string;
  fetchProfileAddresses: () => Promise<void>; // Function to explicitly fetch profile addresses
  connectBrc100: () => Promise<{ success: boolean; error?: string }>;
  disconnectBrc100: () => Promise<void>;
}

interface WalletContextProps extends WalletState, WalletActions {}

const WalletContext = createContext<WalletContextProps | undefined>(undefined);

interface WalletProviderProps {
  children: ReactNode;
}

export const WalletProvider: React.FC<WalletProviderProps> = ({ children }) => {
  // Local Wallet State
  const [isWalletInitialized, setIsWalletInitialized] = useState(false);
  const [walletMode, setWalletModeState] = useState<WalletMode | null>(null);
  const [walletAddress, setWalletAddress] = useState('');
  const [ownerAddress, setOwnerAddress] = useState('');
  const [walletBalance, setWalletBalance] = useState<number>(0);
  const [confirmedBalance, setConfirmedBalance] = useState<number>(0);
  const [unconfirmedBalance, setUnconfirmedBalance] = useState<number>(0);
  const [unconfirmedTxs, setUnconfirmedTxs] = useState<Array<{txid: string; value: number}>>([]);
  const [fundingUtxoCount, setFundingUtxoCount] = useState<number>(0);
  const [rawFundingOutputs, setRawFundingOutputs] = useState<
    Array<{ satoshis: number; isChangeTag: boolean; outpointKey?: string }>
  >([]);
  const [hasLoadedFundingBalance, setHasLoadedFundingBalance] = useState(false);
  const [pendingFundingVersion, setPendingFundingVersion] = useState(0);

  // Profile Wallet State
  const [profileOwnerAddress, setProfileOwnerAddress] = useState<string | null>(null);
  const [profilePaymentAddress, setProfilePaymentAddress] = useState<string | null>(null);
  const [profileUsername, setProfileUsername] = useState<string | null>(null);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);

  // General State
  const { bsvPrice } = useBSVPrice();
  const { contractSats, contractServiceFeeSats } = useVznContractConfig(isWalletInitialized);

  useEffect(() => {
    const handlePendingChange = () => {
      setPendingFundingVersion((v) => v + 1);
    };
    window.addEventListener('vzn-pending-funding-change', handlePendingChange);
    return () => {
      window.removeEventListener('vzn-pending-funding-change', handlePendingChange);
    };
  }, []);

  const fundingOutputSummaries = useMemo(() => {
    void pendingFundingVersion;
    const pendingKeys = new Set(getPendingFundingOutpointKeys());
    if (pendingKeys.size === 0) {
      return rawFundingOutputs;
    }
    return rawFundingOutputs.filter(
      (output) => !output.outpointKey || !pendingKeys.has(output.outpointKey)
    );
  }, [rawFundingOutputs, pendingFundingVersion]);

  const mintReadyUtxoCount = useMemo<number | null>(() => {
    if (!isWalletInitialized || !hasLoadedFundingBalance) {
      return null;
    }
    const mintOutputSatoshis =
      typeof contractSats === 'number' &&
      contractSats > 0 &&
      typeof contractServiceFeeSats === 'number'
        ? mintFundingOutputSatoshis(contractSats, contractServiceFeeSats)
        : null;
    return fundingOutputSummaries.filter((output) =>
      mintOutputSatoshis !== null
        ? output.satoshis >= mintOutputSatoshis
        : !output.isChangeTag
    ).length;
  }, [
    isWalletInitialized,
    hasLoadedFundingBalance,
    contractSats,
    contractServiceFeeSats,
    fundingOutputSummaries,
  ]);

  // Loading States
  const [isLoading, setIsLoading] = useState(false);
  const [isFetchingBalance, setIsFetchingBalance] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isConnectingBrc100, setIsConnectingBrc100] = useState(false);
  const [isRestoringBrc100, setIsRestoringBrc100] = useState(false);
  const [isFetchingProfile, setIsFetchingProfile] = useState(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [profileFetchAttempted, setProfileFetchAttempted] = useState(false); // Track initial profile fetch

  const { user: authUser, isLoading: isAuthLoading } = useAuth();
  const { toast } = useToast();

  // Combine loading states for the general `isLoading` flag
  useEffect(() => {
    setIsLoading(
        isFetchingBalance ||
        isSending ||
        isFetchingProfile || // Include profile loading states
        isUpdatingProfile
    );
  }, [
    isFetchingBalance,
    isSending,
    isFetchingProfile,
    isUpdatingProfile,
  ]);

  useEffect(() => {
    setIsWalletInitialized(false);
    setWalletAddress('');
    setOwnerAddress('');
  }, []);

  // --- Fetch funding basket balance directly from BRC-100 (no WhatsOnChain dependency) ---
  const fetchDetailedBalance = useCallback(async () => {
    if (!isWalletInitialized || !walletAddress) {
      console.log('Skipping detailed balance fetch: Wallet not initialized or address missing.');
      return;
    }
    setIsFetchingBalance(true);
    try {
      const [
        { listBrc100BasketOutputs, parseOutpoint },
        { BRC100_FUNDING_BASKET },
      ] = await Promise.all([
        import('@/app/lib/brc100/baskets'),
        import('@/app/lib/brc100/constants'),
      ]);
      const listing = await listBrc100BasketOutputs(BRC100_FUNDING_BASKET);
      const mappedOutputs = listing.spendableOutputs.map((output) => {
        const parsed = parseOutpoint(output.outpoint);
        return {
          satoshis: output.satoshis ?? 0,
          isChangeTag: Boolean(output.tags?.includes('change')),
          outpointKey: parsed ? `${parsed.txid}:${parsed.vout}` : undefined,
        };
      });
      const pendingFundingKeys = new Set(getPendingFundingOutpointKeys());
      const availableSpendableOutputs = mappedOutputs.filter(
        (output) => !output.outpointKey || !pendingFundingKeys.has(output.outpointKey)
      );
      const spendableSats = availableSpendableOutputs.reduce(
        (sum, output) => sum + output.satoshis,
        0
      );
      const utxoCount = availableSpendableOutputs.length;

      setWalletBalance(spendableSats);
      setConfirmedBalance(spendableSats);
      setUnconfirmedBalance(0);
      setUnconfirmedTxs([]);
      setFundingUtxoCount(utxoCount);
      setRawFundingOutputs(mappedOutputs);
      setHasLoadedFundingBalance(true);

      console.log('Basket balance updated from BRC-100 funding basket:', {
        basket: BRC100_FUNDING_BASKET,
        spendableSats,
        utxoCount,
        totalOutputs: listing.totalOutputs,
      });
    } catch (error) {
      console.warn('Error fetching BRC-100 funding basket balance:', error);
      setWalletBalance(0);
      setConfirmedBalance(0);
      setUnconfirmedBalance(0);
      setUnconfirmedTxs([]);
      setFundingUtxoCount(0);
      setRawFundingOutputs([]);
    } finally {
      setIsFetchingBalance(false);
    }
  }, [isWalletInitialized, walletAddress]);

  const fetchBalance = useCallback(async () => {
    await fetchDetailedBalance();
  }, [fetchDetailedBalance]);

  // --- Effect to fetch detailed balance when local wallet initializes ---
  useEffect(() => {
      if (isWalletInitialized && walletAddress) {
          console.log('useWallet Effect: Local wallet initialized, fetching detailed balance...');
          fetchDetailedBalance();
      }
      // We don't fetch if isWalletInitialized becomes false (e.g., on unlink/logout)
  }, [isWalletInitialized, walletAddress, fetchDetailedBalance]);


  // --- New Function: Fetch profile addresses ---
  const fetchProfileAddresses = useCallback(async () => {
    console.log('Fetching profile addresses...');
    setIsFetchingProfile(true);
    setProfileOwnerAddress(null); // Reset before fetching
    setProfilePaymentAddress(null);
    setProfileUsername(null);
    setProfileAvatarUrl(null);
    try {
      const response = await fetch('/api/profiles/me'); // Use the GET endpoint
      if (!response.ok) {
          if (response.status === 401) {
              console.warn('Not authorized to fetch profile addresses (likely not logged in yet).');
              // Don't show error toast here, might be expected during login flow
              return; // Exit silently
          }
          const errorData = await response.json().catch(() => ({})); // Try to parse error
          throw new Error(errorData.error || `Failed to fetch profile: ${response.statusText}`);
      }
      const data = await response.json();
      console.log('Profile data fetched:', data);
      setProfileOwnerAddress(data.owner_address || null);
      setProfilePaymentAddress(data.payment_address || null);
      setProfileUsername(data.username || null);
      setProfileAvatarUrl(data.avatar_url || null);
    } catch (error) {
      console.error('Error fetching profile addresses:', error);
      toast({
        variant: 'destructive',
        description: `Could not load profile data: ${(error as Error).message}`,
        duration: 2000,
      });
      // Keep addresses as null on error
    } finally {
      setIsFetchingProfile(false);
    }
  }, [toast]);

  const applyBrc100Connection = useCallback(
    (owner: string, payment: string) => {
      setWalletModeState('brc100');
      setOwnerAddress(owner);
      setWalletAddress(payment);
      setProfileOwnerAddress(owner);
      setProfilePaymentAddress(payment);
      setIsWalletInitialized(true);
      setWalletBalance(0);
    },
    []
  );

  const connectBrc100 = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    setIsConnectingBrc100(true);
    try {
      if (!authUser) {
        return {
          success: false,
          error: 'Log in with your BRC-100 wallet first',
        };
      }

      const connection = await connectBrc100Wallet();

      const response = await fetch('/api/profiles/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          owner_address: connection.ownerAddress,
          payment_address: connection.paymentAddress,
        }),
      });
      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save BRC-100 addresses to profile');
      }

      applyBrc100Connection(connection.ownerAddress, connection.paymentAddress);
      return { success: true };
    } catch (error) {
      console.error('[brc100] connect failed:', error);
      const message = error instanceof Error ? error.message : String(error);
      return { success: false, error: message };
    } finally {
      setIsConnectingBrc100(false);
    }
  }, [applyBrc100Connection, authUser]);

  const disconnectBrc100 = useCallback(async (): Promise<void> => {
    clearBrc100Session();
    setWalletModeState(null);
    setIsWalletInitialized(false);
    setWalletAddress('');
    setOwnerAddress('');
    setWalletBalance(0);
    setRawFundingOutputs([]);
    setHasLoadedFundingBalance(false);
  }, []);

  const sendTransaction = useCallback(
    async (amount: number, address: string): Promise<string | null> => {
      if (!isWalletInitialized) {
        toast({ variant: 'destructive', description: 'Wallet not initialized', duration: 1000 });
        return null;
      }
      if (!address || !amount || amount <= 0) {
        toast({ variant: 'destructive', description: 'Invalid address or amount', duration: 1000 });
        return null;
      }
      console.log(`Sending ${amount} sats to ${address}`);
      setIsSending(true);
      try {
        const { P2PKH } = await loadBsvSdk();
        const { getBrc100WalletClient } = await import('@/app/lib/brc100/client');
        const wallet = getBrc100WalletClient();
        const result = await wallet.createAction({
          description: 'Send BSV payment',
          outputs: [
            {
              lockingScript: new P2PKH().lock(address).toHex(),
              satoshis: Math.floor(amount),
              outputDescription: 'Payment output',
            },
          ],
        });
        const txid = result.txid;
        if (!txid) {
          throw new Error('BRC-100 wallet did not return a txid');
        }
        await fetchDetailedBalance();
        toast({ description: `Transaction sent: ${txid.substring(0, 8)}...`, duration: 2000 });
        return txid;
      } catch (error) {
        console.error('Send error in context:', error);
        toast({
          variant: 'destructive',
          description: `Failed to send transaction: ${(error as ErrorWithMessage).toString()}`,
          duration: 1500,
        });
        return null;
      } finally {
        setIsSending(false);
      }
    },
    [isWalletInitialized, fetchDetailedBalance, toast]
  );

  const prepareMintFundingOutputs = useCallback(
    async (outputSatoshis: number, count: number): Promise<string | null> => {
      if (!isWalletInitialized) {
        toast({ variant: 'destructive', description: 'Wallet not initialized', duration: 1000 });
        return null;
      }
      if (!walletAddress) {
        toast({ variant: 'destructive', description: 'Payment address unavailable', duration: 1000 });
        return null;
      }
      if (!Number.isInteger(outputSatoshis) || outputSatoshis <= 0) {
        toast({ variant: 'destructive', description: 'Invalid mint funding size', duration: 1000 });
        return null;
      }
      if (!Number.isInteger(count) || count < 1) {
        toast({ variant: 'destructive', description: 'Choose at least one mint UTXO', duration: 1000 });
        return null;
      }

      console.log('Preparing mint funding outputs', {
        outputSatoshis,
        count,
        walletAddress,
      });
      setIsSending(true);
      try {
        // Move sats from the wallet change pool onto the derived funding address.
        const [{ topUpBrc100Funding }, { clearFundingPrefetch }] = await Promise.all([
          import('@/app/lib/brc100/funding'),
          import('@/app/lib/mint-prefetch'),
        ]);
        const { txid } = await topUpBrc100Funding(outputSatoshis, count);
        clearFundingPrefetch();
        await fetchDetailedBalance();
        return txid;
      } catch (error) {
        console.error('Prepare LLM funding error:', error);
        toast({
          variant: 'destructive',
          description: `Failed to prepare LLM UTXOs: ${(error as ErrorWithMessage).toString()}`,
          duration: 2500,
        });
        return null;
      } finally {
        setIsSending(false);
      }
    },
    [isWalletInitialized, fetchDetailedBalance, toast, walletAddress]
  );

  const sweepMintFundingToDefault = useCallback(async (): Promise<string | null> => {
    if (!isWalletInitialized) {
      toast({ variant: 'destructive', description: 'Wallet not initialized', duration: 1000 });
      return null;
    }

    setIsSending(true);
    try {
      const [{ sweepBrc100FundingToDefault }, { clearFundingPrefetch }] = await Promise.all([
        import('@/app/lib/brc100/funding'),
        import('@/app/lib/mint-prefetch'),
      ]);
      const { txid, satoshis, outputCount } = await sweepBrc100FundingToDefault();
      clearFundingPrefetch();
      await fetchDetailedBalance();
      toast({
        description: `Swept ${satoshis.toLocaleString()} sats from ${outputCount} funding UTXO${outputCount === 1 ? '' : 's'}: ${txid.substring(0, 8)}...`,
        duration: 2500,
      });
      return txid;
    } catch (error) {
      console.error('Sweep mint funding error:', error);
      toast({
        variant: 'destructive',
        description: `Failed to sweep funding: ${(error as ErrorWithMessage).toString()}`,
        duration: 2500,
      });
      return null;
    } finally {
      setIsSending(false);
    }
  }, [isWalletInitialized, fetchDetailedBalance, toast]);

  const copyToClipboard = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ description: "Address copied to clipboard", duration: 1500 });
    } catch (err) {
      console.error('Failed to copy:', err);
      toast({ variant: "destructive", description: "Failed to copy address", duration: 1500 });
    }
  }, [toast]);

  const calculateUSDValue = useCallback((sats: number): string => {
      const satoshis = Number(sats);
      if (isNaN(satoshis) || bsvPrice <= 0) {
          return '0.0000';
      }
      const bsv = satoshis / 100000000;
      const usd = bsv * bsvPrice;
      if (isNaN(usd)) {
          return '0.0000';
      }
      return usd.toLocaleString('en-US', {
          minimumFractionDigits: 4,
          maximumFractionDigits: 4
      });
  }, [bsvPrice]);


  const logout = useCallback(() => {
    clearBrc100Session({ clearPreference: true });
    setWalletModeState(null);
    setIsWalletInitialized(false);
    setWalletAddress('');
    setOwnerAddress('');
    setWalletBalance(0);
    setProfileOwnerAddress(null); // Clear profile addresses on logout
    setProfilePaymentAddress(null);
    setProfileFetchAttempted(false); // Reset fetch attempt flag on logout

    window.dispatchEvent(new Event('walletDisconnected'));
  }, []);

  // --- Track user ID to detect user changes ---
  const [previousUserId, setPreviousUserId] = useState<string | null>(null);
  
  // --- Effect to Reset State When User Changes ---
  useEffect(() => {
    const currentUserId = authUser?.id || null;
    
    // If user changed (logged out, logged in as different user, or new signup)
    if (previousUserId !== null && previousUserId !== currentUserId) {
      console.log('WalletProvider: User changed from', previousUserId, 'to', currentUserId, '- resetting all state');
      
      // Clear sessionStorage wallet data (keep BRC-100 preference for next login)
      clearBrc100Session({ clearPreference: false });
      sessionStorage.removeItem('walletAddress');
      sessionStorage.removeItem('ownerAddress');
      sessionStorage.removeItem('walletKey');
      sessionStorage.removeItem('ownerKey');
      
      // Reset wallet state
      setWalletModeState(null);
      setIsWalletInitialized(false);
      setWalletAddress('');
      setOwnerAddress('');
      setWalletBalance(0);
      setConfirmedBalance(0);
      setUnconfirmedBalance(0);
      setUnconfirmedTxs([]);
      
      // Reset profile state
      setProfileOwnerAddress(null);
      setProfilePaymentAddress(null);
      setProfileUsername(null);
      setProfileAvatarUrl(null);
      
      // Reset profile fetch flag so it will fetch again for new user
      setProfileFetchAttempted(false);
    }
    
    // Update the tracked user ID
    setPreviousUserId(currentUserId);
  }, [authUser?.id, previousUserId]);

  // --- Effect to Fetch Profile on Auth Change ---
  useEffect(() => {
    // Fetch profile ONLY when:
    // 1. Auth state is finalized (not loading) and we have a user
    // 2. We haven't already attempted to fetch the profile in this session
    // 3. We aren't already in the middle of fetching it
    if (authUser && !isAuthLoading && !profileFetchAttempted && !isFetchingProfile) {
      console.log('WalletProvider: Auth user detected AND profile fetch not attempted, triggering...');
      setProfileFetchAttempted(true); // Mark that we are attempting the fetch
      fetchProfileAddresses();
    }
    // Dependencies focus on auth state and fetching status
  }, [authUser, isAuthLoading, isFetchingProfile, profileFetchAttempted, fetchProfileAddresses]);

  // After BRC-100 login, connectBrc100Wallet already wrote sessionStorage — hydrate immediately.
  useEffect(() => {
    if (isAuthLoading || !authUser || isWalletInitialized) return;
    if (typeof window === 'undefined') return;

    const owner = sessionStorage.getItem('ownerAddress');
    const payment = sessionStorage.getItem('walletAddress');
    const mode = getWalletMode();
    if (owner && payment && mode === 'brc100') {
      applyBrc100Connection(owner, payment);
    }
  }, [applyBrc100Connection, authUser, isAuthLoading, isWalletInitialized]);

  // --- Effect for Automatic Wallet Restoration on Refresh ---
  useEffect(() => {
    console.log('Auto-restore Check: Running effect...');
    // Conditions to attempt auto-restore:
    // 1. Auth is loaded and user is logged in
    // 2. Profile fetch is complete
    // 3. Wallet is NOT already initialized in this session
    if (!isAuthLoading && authUser && !isFetchingProfile && !isWalletInitialized) {
      console.log('Auto-restore Check: Conditions met. Profile addresses:', profileOwnerAddress, profilePaymentAddress);

      if (profileOwnerAddress && profilePaymentAddress) {
        console.log('Auto-restore Check: Attempting BRC-100 session restore...');
        setIsRestoringBrc100(true);
        void restoreBrc100Session()
          .then((connection) => {
            if (!connection) {
              console.warn('Auto-restore Check: BRC-100 restore failed.');
              return;
            }
            setWalletModeState('brc100');
            setOwnerAddress(connection.ownerAddress);
            setWalletAddress(connection.paymentAddress);
            setProfileOwnerAddress(connection.ownerAddress);
            setProfilePaymentAddress(connection.paymentAddress);
            setIsWalletInitialized(true);

            // Keep profile addresses in sync if the wallet rotated keys.
            if (
              connection.ownerAddress !== profileOwnerAddress ||
              connection.paymentAddress !== profilePaymentAddress
            ) {
              void fetch('/api/profiles/me', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  owner_address: connection.ownerAddress,
                  payment_address: connection.paymentAddress,
                }),
              }).catch((error) => {
                console.warn('[brc100] profile address sync failed:', error);
              });
            }
          })
          .finally(() => {
            setIsRestoringBrc100(false);
          });
      } else {
         console.log('Auto-restore Check: Profile has no linked addresses. Skipping restore.');
      }
    } else {
       console.log('Auto-restore Check: Conditions not met or wallet already initialized.', { isAuthLoading, hasAuthUser: !!authUser, isFetchingProfile, isWalletInitialized });
    }
  }, [
    isAuthLoading,
    authUser,
    isFetchingProfile,
    profileOwnerAddress,
    profilePaymentAddress,
    isWalletInitialized,
  ]);

  const contextValue: WalletContextProps = {
    // State
    isWalletInitialized,
    walletMode,
    walletAddress, // Active payment address
    ownerAddress, // Active owner address
    profileOwnerAddress, // Profile owner address
    profilePaymentAddress, // Profile payment address
    profileUsername, // Profile username
    profileAvatarUrl, // Profile avatar URL
    walletBalance,
    confirmedBalance,
    unconfirmedBalance,
    unconfirmedTxs,
    fundingUtxoCount,
    fundingOutputSummaries,
    mintReadyUtxoCount,
    bsvPrice,
    isWalletReady: !!authUser && !!profileOwnerAddress && !!profilePaymentAddress && isWalletInitialized && ownerAddress === profileOwnerAddress && walletAddress === profilePaymentAddress && !isFetchingProfile,
    isLoading,
    isFetchingBalance,
    isSending,
    isConnectingBrc100,
    isRestoringBrc100,
    isFetchingProfile,
    isUpdatingProfile,
    // Actions
    logout,
    fetchBalance,
    fetchDetailedBalance,
    sendTransaction,
    prepareMintFundingOutputs,
    sweepMintFundingToDefault,
    copyToClipboard,
    calculateUSDValue,
    fetchProfileAddresses, // Expose fetch
    connectBrc100,
    disconnectBrc100,
  };

  return (
    <WalletContext.Provider value={contextValue}>
      {children}
    </WalletContext.Provider>
  );
};

export const useWallet = (): WalletContextProps => {
  const context = useContext(WalletContext);
  if (context === undefined) {
    throw new Error('useWallet must be used within a WalletProvider');
  }
  return context;
};