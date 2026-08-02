
  interface Window {
    bsv?: unknown;
    localStorage: {
      walletAddress: string;
      walletKey: string;
      ownerKey: string;
      ownerAddress: string;
      ownerPublicKey: string;
    } & Storage;
  }
