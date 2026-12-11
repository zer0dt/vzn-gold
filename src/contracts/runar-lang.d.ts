/**
 * Ambient TypeScript declarations for `runar-lang` (matching icellan/runar 1.0.0-rc.1).
 *
 * `.runar.ts` files are compiled to Bitcoin Script by the Rúnar compiler (`icellan/runar`
 * >= 1.0.0-rc.1) and are never executed directly by Node.js or Next.js. Keeping these
 * declarations locally lets `tsc --noEmit` and `next build` strictly type-check `.runar.ts`
 * contracts without depending on pre-1.0 npm releases (such as 0.4.6, which predates the
 * BUG-100 OP_PUSH_TX fix and `@sighash` directive).
 */
declare module 'runar-lang' {
  export type ByteString = string & { readonly __brand?: 'ByteString' };
  export type PubKey = ByteString & { readonly __subbrand?: 'PubKey' };
  export type Sig = ByteString & { readonly __subbrand?: 'Sig' };
  export type Sha256 = ByteString & { readonly __subbrand?: 'Sha256' };
  export type Ripemd160 = ByteString & { readonly __subbrand?: 'Ripemd160' };
  export type Addr = Ripemd160;
  export type SigHashPreimage = ByteString & { readonly __subbrand?: 'SigHashPreimage' };
  export type Point = ByteString & { readonly __subbrand?: 'Point' };

  export function toByteString(hex: string): ByteString;

  export function assert(condition: boolean, message?: string): void;

  export function sha256(data: ByteString): Sha256;
  export function ripemd160(data: ByteString): Ripemd160;
  export function hash160(data: ByteString): Ripemd160;
  export function hash256(data: ByteString): Sha256;
  export function checkSig(sig: Sig, pubKey: PubKey): boolean;

  export function len(data: ByteString): bigint;
  export function cat(a: ByteString, b: ByteString): ByteString;
  export function substr(data: ByteString, start: bigint, length: bigint): ByteString;
  export function left(data: ByteString, n: bigint): ByteString;
  export function right(data: ByteString, n: bigint): ByteString;
  export function split(data: ByteString, pos: bigint): ByteString;
  export function reverseBytes(data: ByteString): ByteString;

  export function num2bin(n: bigint, size: bigint): ByteString;
  export function bin2num(data: ByteString): bigint;
  export function int2str(n: bigint, size: bigint): ByteString;

  export function abs(n: bigint): bigint;
  export function min(a: bigint, b: bigint): bigint;
  export function max(a: bigint, b: bigint): bigint;
  export function within(x: bigint, lo: bigint, hi: bigint): boolean;
  export function safediv(a: bigint, b: bigint): bigint;
  export function safemod(a: bigint, b: bigint): bigint;
  export function clamp(val: bigint, lo: bigint, hi: bigint): bigint;

  export function checkPreimage(txPreimage: SigHashPreimage): boolean;
  export function extractVersion(txPreimage: SigHashPreimage): bigint;
  export function extractHashPrevouts(txPreimage: SigHashPreimage): Sha256;
  export function extractHashSequence(txPreimage: SigHashPreimage): Sha256;
  export function extractOutpoint(txPreimage: SigHashPreimage): ByteString;
  export function extractInputIndex(txPreimage: SigHashPreimage): bigint;
  export function extractScriptCode(txPreimage: SigHashPreimage): ByteString;
  export function extractAmount(txPreimage: SigHashPreimage): bigint;
  export function extractSequence(txPreimage: SigHashPreimage): bigint;
  export function extractOutputHash(txPreimage: SigHashPreimage): Sha256;
  export function extractOutputs(txPreimage: SigHashPreimage): Sha256;
  export function extractLocktime(txPreimage: SigHashPreimage): bigint;
  export function extractSigHashType(txPreimage: SigHashPreimage): bigint;
  export function currentBlockHeight(): bigint;
  export function continuationAmount(): bigint;

  export abstract class SmartContract {
    constructor(...args: unknown[]);
    protected getStateScript(): ByteString;
    protected buildP2PKH(addr: Addr): ByteString;
  }

  export abstract class StatefulSmartContract extends SmartContract {
    protected readonly txPreimage: SigHashPreimage;
    protected addOutput(satoshis: bigint, ...stateValues: unknown[]): void;
    protected addRawOutput(satoshis: bigint, scriptBytes: ByteString): void;
    protected addDataOutput(satoshis: bigint, scriptBytes: ByteString): void;
  }
}
