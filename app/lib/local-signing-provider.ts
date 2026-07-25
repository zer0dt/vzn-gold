import { bsv, Provider, type TransactionResponse, type UTXO } from 'scrypt-ts'

/**
 * A provider that performs no network I/O.
 *
 * The mint path uses its signer purely to produce signatures locally: funding UTXOs come from
 * `wallet-payment` (WhatsOnChain, called directly from the browser) and the finished transaction
 * is submitted through `/api/beef-cache`. The provider is only present because `TestWallet`
 * requires one, so using this instead of `OrdiProvider` keeps scrypt-ts's `DefaultProvider`
 * stack — five HTTP providers plus `superagent` — out of the client bundle.
 *
 * `scrypt-ts`'s own `DummyProvider` is unsuitable: its `getNetwork()` is hard-coded to testnet,
 * and `TestWallet.network` (and therefore `TestWallet.addresses`) is derived from the provider.
 */
export class LocalSigningProvider extends Provider {
  private network = bsv.Networks.mainnet

  isConnected(): boolean {
    return true
  }

  connect(): Promise<this> {
    return Promise.resolve(this)
  }

  updateNetwork(network: bsv.Networks.Network): void {
    this.network = network
  }

  getNetwork(): bsv.Networks.Network {
    return this.network
  }

  getFeePerKb(): Promise<number> {
    // Never consulted: the fee rate is set explicitly on the transaction before signing.
    return Promise.resolve(1)
  }

  sendRawTransaction(): Promise<string> {
    throw new Error('LocalSigningProvider cannot broadcast; submit through /api/beef-cache')
  }

  getTransaction(): Promise<TransactionResponse> {
    throw new Error('LocalSigningProvider cannot fetch transactions')
  }

  listUnspent(): Promise<UTXO[]> {
    throw new Error('LocalSigningProvider cannot list UTXOs; use wallet-payment')
  }

  getBalance(): Promise<{ confirmed: number; unconfirmed: number }> {
    throw new Error('LocalSigningProvider cannot fetch balances')
  }
}
