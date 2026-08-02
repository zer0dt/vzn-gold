'use client'

import type React from 'react';
import {
  createContext,
  useState,
  useEffect,
  useContext,
  useCallback,
  type ReactNode,
} from 'react'
import { useToast } from '@/app/hooks/use-toast';
import { useBSVPrice } from '@/app/hooks/use-bsv-price';
import { useAuth } from '@/app/contexts/AuthContext';
import type { WalletMode } from '@/app/lib/brc100/constants';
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
  confirmedBalance: number; // NEW: Confirmed balance
  unconfirmedBalance: number; // NEW: Unconfirmed balance (will be 0 due to API issues)
  unconfirmedTxs: Array<{txid: string; value: number}>; // NEW: Array of unconfirmed transactions
  bsvPrice: number;
  isWalletReady: boolean; // NEW: Computed property for wallet readiness
  isLoading: boolean;
  isFetchingBalance: boolean;
  isSending: boolean;
  isConnectingBrc100: boolean;
  isRestoringBrc100: boolean;
  isFetchingProfile: boolean; // Loading state for fetching profile addresses
  isUpdatingProfile: boolean; // Loading state for updating profile addresses
  isCreatingListing: boolean;
}

// Define the Utxo type expected by js-1sat-ord if not already accessible
// This should match the Utxo type from 'js-1sat-ord'
interface AdaptedUtxo {
  txid: string;
  vout: number;
  satoshis: number;
  script: string; // Script hex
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
  unlinkProfileWallet: () => Promise<boolean>; // New action to unlink wallet from profile
  signAndFundTx: (rawtx: string) => Promise<string>; // New action for funding/signing
  getUtxosForOrdinalCreation: (estimatedAmountInSats: number) => Promise<AdaptedUtxo[]>; // New action
  createTokenListing: (
    tokenUtxos: Array<{ txid: string; vout: number; amt: string; script: string }>,
    pricePerToken: number,
    tokensToList: number,
    tokenId: string,
    decimals?: number
  ) => Promise<{ success: boolean; txid?: string }>; // Create BSV21 token listing
  purchaseTokenListing: (
    listing: { txid: string; vout: number; amt: string; script: string; price: string; payout: string },
    tokenId: string
  ) => Promise<{ success: boolean; txid?: string }>; // Purchase BSV21 token listing
  cancelTokenListing: (
    listing: { txid: string; vout: number; script: string; amt: string },
    tokenId: string
  ) => Promise<{ success: boolean; txid?: string }>; // Cancel BSV21 token listing
  isPurchasingToken: boolean; // Loading state for token purchase
  isCancellingTokenListing: boolean; // Loading state for token listing cancellation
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

  // Profile Wallet State
  const [profileOwnerAddress, setProfileOwnerAddress] = useState<string | null>(null);
  const [profilePaymentAddress, setProfilePaymentAddress] = useState<string | null>(null);
  const [profileUsername, setProfileUsername] = useState<string | null>(null);
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string | null>(null);

  // General State
  const { bsvPrice } = useBSVPrice();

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

  const fetchBalance = useCallback(async () => {
    // Use internal state `walletAddress` instead of localStorage directly
    if (!isWalletInitialized || !walletAddress) {
      console.log('Skipping balance fetch: Wallet not initialized or address missing.');
      return;
    }
    console.log('Fetching balance for address:', walletAddress);
    setIsFetchingBalance(true);
    try {
      // Payment address is the derived mint funding address — balance via WOC.
      const { getWalletBalance } = await loadWalletPayment();
      const balanceInSatoshis = await getWalletBalance(walletAddress);
      setWalletBalance(balanceInSatoshis);
      console.log('Balance updated:', balanceInSatoshis);
    } catch (error) {
      console.error('Error fetching balance:', error);
      toast({
        variant: 'destructive',
        description:
          error instanceof Error ? error.message : 'Error fetching balance',
        duration: 2500,
      });
      setWalletBalance(0); // Reset balance on error
    } finally {
      setIsFetchingBalance(false);
    }
  }, [isWalletInitialized, walletAddress, walletMode, toast]);

  // --- New Function: Fetch detailed balance (confirmed and unconfirmed) ---
  const fetchDetailedBalance = useCallback(async () => {
    if (!isWalletInitialized || !walletAddress) {
      console.log('Skipping detailed balance fetch: Wallet not initialized or address missing.');
      return;
    }
    console.log('Fetching detailed balance for address:', walletAddress);
    setIsFetchingBalance(true);
    try {
      // Payment / mint-funding address on-chain. Prefer /unspent/all so mempool
      // UTXOs (e.g. just-prepared mint packs) contribute real satoshi values —
      // the /unconfirmed/unspent endpoint often returns value: 0.
      const [allResponse, confirmedResponse, unconfirmedResponse] = await Promise.all([
        fetch(`https://api.whatsonchain.com/v1/bsv/main/address/${walletAddress}/unspent/all`),
        fetch(`https://api.whatsonchain.com/v1/bsv/main/address/${walletAddress}/confirmed/unspent`),
        fetch(`https://api.whatsonchain.com/v1/bsv/main/address/${walletAddress}/unconfirmed/unspent`),
      ]);

      const readWocResult = async (response: Response, label: string) => {
        if (response.status === 404) return { result: [] as any[] };
        if (!response.ok) {
          throw new Error(`Failed to fetch ${label} UTXOs (status: ${response.status})`);
        }
        const data = await response.json();
        if (data.error && data.error !== '') {
          throw new Error(`${label} UTXOs API error: ${data.error}`);
        }
        return data;
      };

      const [allData, confirmedData, unconfirmedData] = await Promise.all([
        readWocResult(allResponse, 'all'),
        readWocResult(confirmedResponse, 'confirmed'),
        readWocResult(unconfirmedResponse, 'unconfirmed'),
      ]);

      const allUtxos = (allData.result || []).filter((utxo: any) => !utxo.isSpentInMempoolTx);
      const totalBalance = allUtxos.reduce(
        (sum: number, utxo: any) => sum + (utxo.value || utxo.satoshis || 0),
        0
      );

      const confirmedUtxos = confirmedData.result || [];
      const availableConfirmedUtxos = confirmedUtxos.filter((utxo: any) => !utxo.isSpentInMempoolTx);
      const confirmedSats = availableConfirmedUtxos.reduce(
        (sum: number, utxo: any) => sum + (utxo.value || 0),
        0
      );

      const unconfirmedUtxos = unconfirmedData.result || [];
      const unconfirmedTxList = unconfirmedUtxos.map((utxo: any) => ({
        txid: utxo.tx_hash || utxo.txid,
        value: utxo.value || 0,
      }));
      const unconfirmedSats = Math.max(0, totalBalance - confirmedSats);

      setWalletBalance(totalBalance);
      setConfirmedBalance(confirmedSats);
      setUnconfirmedBalance(unconfirmedSats);
      setUnconfirmedTxs(unconfirmedTxList);

      console.log('Detailed balance updated using WhatsOnChain APIs:', {
        address: walletAddress,
        total: totalBalance,
        confirmed: confirmedSats,
        unconfirmed: unconfirmedSats,
        confirmedUtxoCount: availableConfirmedUtxos.length,
        allUtxoCount: allUtxos.length,
        unconfirmedTxCount: unconfirmedTxList.length,
        unconfirmedTxs: unconfirmedTxList,
      });

    } catch (error) {
      console.error('Error fetching detailed balance:', error);
      toast({
        variant: 'destructive',
        description:
          error instanceof Error ? error.message : 'Error fetching balance details',
        duration: 2500,
      });
      // Reset balances on error
      setWalletBalance(0);
      setConfirmedBalance(0);
      setUnconfirmedBalance(0);
      setUnconfirmedTxs([]);
    } finally {
      setIsFetchingBalance(false);
    }
  }, [isWalletInitialized, walletAddress, walletMode, toast]);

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

  // --- Unlink wallet from profile ---
  const unlinkProfileWallet = useCallback(async (): Promise<boolean> => {
      console.log('Unlinking wallet from profile via API...');
      setIsUpdatingProfile(true); // Reuse updating state
      try {
          const response = await fetch('/api/profiles/me', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                  owner_address: null,
                  payment_address: null,
              }),
          });

          if (!response.ok) {
              const errorData = await response.json().catch(() => ({}));
              throw new Error(errorData.error || `Failed to unlink profile: ${response.statusText}`);
          }

          // Update local state to reflect unlinking
          setProfileOwnerAddress(null);
          setProfilePaymentAddress(null);

          // Also clear the locally active wallet state
          console.log(' -> Clearing locally active wallet state after unlinking.');
          clearBrc100Session({ clearPreference: true });
          setWalletModeState(null);
          setIsWalletInitialized(false);
          setWalletAddress('');
          setOwnerAddress('');
          setWalletBalance(0); // Reset balance too

          return true;

      } catch (error) {
          console.error('Error unlinking profile wallet:', error);
          toast({
              variant: "destructive",
              title: "Unlink Failed",
              description: `Could not unlink wallet: ${(error as Error).message}`,
              duration: 2000,
          });
          return false;
      } finally {
          setIsUpdatingProfile(false);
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
        const { topUpBrc100Funding } = await import('@/app/lib/brc100/funding');
        const { txid } = await topUpBrc100Funding(outputSatoshis, count);
        await fetchDetailedBalance();
        toast({
          description: `Prepared ${count} LLM UTXO${count === 1 ? '' : 's'}: ${txid.substring(0, 8)}...`,
          duration: 2500,
        });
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
      const { sweepBrc100FundingToDefault } = await import('@/app/lib/brc100/funding');
      const { txid, satoshis, outputCount } = await sweepBrc100FundingToDefault();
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

  const signAndFundTx = useCallback(async (_rawtx: string): Promise<string> => {
    toast({
      variant: 'destructive',
      description: 'Local WIF funding is removed. Use a connected BRC-100 wallet.',
      duration: 2500,
    });
    throw new Error('signAndFundTx is not available with BRC-100');
  }, [toast]);

  // --- New Function: Get UTXOs for Ordinal Creation ---
  const getUtxosForOrdinalCreation = useCallback(async (estimatedAmountInSats: number): Promise<AdaptedUtxo[]> => {
    if (!isWalletInitialized || !walletAddress) {
      toast({ variant: 'destructive', description: 'Wallet not initialized or address missing.', duration: 2000 });
      throw new Error('Wallet not initialized or address missing.');
    }

    console.log(`getUtxosForOrdinalCreation: Fetching UTXOs for approx ${estimatedAmountInSats} sats for address ${walletAddress}`);

    try {
      const { getPaymentUTXOs } = await loadWalletPayment();
      const paymentUtxos = await getPaymentUTXOs(walletAddress, estimatedAmountInSats);

      if (!paymentUtxos || paymentUtxos.length === 0) {
        throw new Error(`No UTXOs found for the estimated amount of ${estimatedAmountInSats} sats.`);
      }

      console.log(`getUtxosForOrdinalCreation: Received ${paymentUtxos.length} UTXO(s).`);

      const adaptedUtxos: AdaptedUtxo[] = paymentUtxos.map((utxo: any) => {
        const scriptHex = typeof utxo.script === 'string' ? utxo.script : utxo.script?.toHex?.();
        if (!scriptHex && utxo.script) {
          console.warn('UTXO script cannot be converted to hex:', utxo);
          throw new Error(
            `UTXO (txid: ${utxo.txId || utxo.txid}, vout: ${utxo.outputIndex !== undefined ? utxo.outputIndex : utxo.vout}) has an invalid script format.`
          );
        }
        return {
          txid: utxo.txId || utxo.txid, // Adapt to potential naming differences (txId vs txid)
          vout: utxo.outputIndex !== undefined ? utxo.outputIndex : utxo.vout, // outputIndex vs vout
          satoshis: utxo.satoshis,
          script: scriptHex || '', // Provide empty string if script was null/undefined initially
        };
      });

      console.log(`getUtxosForOrdinalCreation: Adapted ${adaptedUtxos.length} UTXO(s) for js-1sat-ord.`);
      return adaptedUtxos;

    } catch (error) {
      console.error("Error in getUtxosForOrdinalCreation:", error);
      toast({
        variant: "destructive",
        title: "UTXO Fetching Error",
        description: `Failed to get UTXOs for ordinal creation: ${(error as Error).message}`,
        duration: 2000
      });
      throw error; // Re-throw the error
    }
  }, [isWalletInitialized, walletAddress, toast]);

  const createTokenListing = useCallback(async (
    _tokenUtxos: Array<{ txid: string; vout: number; amt: string; script: string }>,
    _pricePerToken: number,
    _tokensToList: number,
    _tokenId: string,
    _decimals: number = 0
  ): Promise<{ success: boolean; txid?: string }> => {
    toast({
      variant: 'destructive',
      title: 'Not available',
      description: 'Token listings require BRC-100 trade support that is not wired yet.',
      duration: 3000,
    });
    return { success: false };
  }, [toast]);

  const purchaseTokenListing = useCallback(async (
    _listing: { txid: string; vout: number; amt: string; script: string; price: string; payout: string },
    _tokenId: string
  ): Promise<{ success: boolean; txid?: string }> => {
    toast({
      variant: 'destructive',
      title: 'Not available',
      description: 'Token purchases require BRC-100 trade support that is not wired yet.',
      duration: 3000,
    });
    return { success: false };
  }, [toast]);

  const cancelTokenListing = useCallback(async (
    _listing: { txid: string; vout: number; script: string; amt: string },
    _tokenId: string
  ): Promise<{ success: boolean; txid?: string }> => {
    toast({
      variant: 'destructive',
      title: 'Not available',
      description: 'Token listing cancellation requires BRC-100 trade support that is not wired yet.',
      duration: 3000,
    });
    return { success: false };
  }, [toast]);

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
    bsvPrice,
    isWalletReady: !!authUser && !!profileOwnerAddress && !!profilePaymentAddress && isWalletInitialized && ownerAddress === profileOwnerAddress && walletAddress === profilePaymentAddress && !isFetchingProfile,
    isLoading,
    isFetchingBalance,
    isSending,
    isConnectingBrc100,
    isRestoringBrc100,
    isFetchingProfile,
    isUpdatingProfile,
    isCreatingListing: false,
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
    unlinkProfileWallet, // Expose unlink action
    signAndFundTx, // Expose the new function
    getUtxosForOrdinalCreation, // Add the new function here
    createTokenListing, // Add BSV21 token listing function
    purchaseTokenListing, // Add BSV21 token purchase function
    cancelTokenListing, // Add BSV21 token listing cancellation function
    isPurchasingToken: false,
    isCancellingTokenListing: false,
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