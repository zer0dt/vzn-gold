import { bsv } from 'scrypt-ts/dist/smart-contract/bsv/index';
import { Provider } from 'scrypt-ts/dist/bsv/abstract-provider';

export { prop, method } from 'scrypt-ts/dist/smart-contract/decorators';
export { SmartContract } from 'scrypt-ts/dist/smart-contract/contract';
export { SmartContractLib } from 'scrypt-ts/dist/smart-contract/library';
export { P2PKH } from 'scrypt-ts/dist/smart-contract/builtins/p2pkh';
export { P2PK } from 'scrypt-ts/dist/smart-contract/builtins/p2pk';
export * from 'scrypt-ts/dist/smart-contract/builtins/types';
export * from 'scrypt-ts/dist/smart-contract/builtins/functions';
export * from 'scrypt-ts/dist/bsv/utils';
export * from 'scrypt-ts/dist/smart-contract/utils';
export {
  toHex,
  buildPublicKeyHashScript,
  buildOpreturnScript,
  FunctionCall,
} from 'scryptlib';
export { bsv };
export * from 'scrypt-ts/dist/bsv/types';
export * from 'scrypt-ts/dist/smart-contract/types/index';
export * from 'scrypt-ts/dist/smart-contract/utils/index';
export { Provider };
export * from 'scrypt-ts/dist/bsv/abstract-signer';
export { TestWallet } from 'scrypt-ts/dist/bsv/wallets/test-wallet';
