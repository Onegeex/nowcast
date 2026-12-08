import nacl from "tweetnacl";
import {
  BaseSignInMessageSignerWalletAdapter,
  isVersionedTransaction,
  WalletNotConnectedError,
  WalletReadyState,
  type WalletName,
} from "@solana/wallet-adapter-base";
import { createSignInMessage } from "@solana/wallet-standard-util";
import type { SolanaSignInInput, SolanaSignInOutput } from "@solana/wallet-standard-features";
import { Keypair, type Transaction, type TransactionVersion, type VersionedTransaction } from "@solana/web3.js";

export const DemoWalletName = "Demo key" as WalletName<"Demo key">;

declare global {
  interface Window {
    __NOWCAST_SECRET?: number[];
  }
}

/** Only appears when a test harness injects a secret before hydration. Not a production wallet. */
export class DemoKeyWallet extends BaseSignInMessageSignerWalletAdapter {
  name = DemoWalletName;
  url = "https://nowcast-one.vercel.app";
  icon =
    "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iOCIgZmlsbD0iIzA3MDgwYyIvPjxwYXRoIGQ9Ik01IDIyLjUgMTEgMTFsNC4yIDcuMkwyMCA4LjUgMjcgMjIuNSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmY2YTNkIiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PC9zdmc+";
  supportedTransactionVersions: ReadonlySet<TransactionVersion> = new Set(["legacy", 0]);
  private _keypair: Keypair | null = null;

  get connecting() {
    return false;
  }
  get publicKey() {
    return this._keypair?.publicKey ?? null;
  }
  get readyState() {
    return typeof window !== "undefined" && window.__NOWCAST_SECRET ? WalletReadyState.Installed : WalletReadyState.NotDetected;
  }

  async connect() {
    const secret = window.__NOWCAST_SECRET;
    if (!secret) throw new WalletNotConnectedError();
    this._keypair = Keypair.fromSecretKey(Uint8Array.from(secret));
    this.emit("connect", this._keypair.publicKey);
  }
  async disconnect() {
    this._keypair = null;
    this.emit("disconnect");
  }
  async signTransaction<T extends Transaction | VersionedTransaction>(transaction: T): Promise<T> {
    if (!this._keypair) throw new WalletNotConnectedError();
    if (isVersionedTransaction(transaction)) transaction.sign([this._keypair]);
    else transaction.partialSign(this._keypair);
    return transaction;
  }
  async signMessage(message: Uint8Array): Promise<Uint8Array> {
    if (!this._keypair) throw new WalletNotConnectedError();
    return nacl.sign.detached(message, this._keypair.secretKey);
  }
  async signIn(input: SolanaSignInInput = {}): Promise<SolanaSignInOutput> {
    if (!this._keypair) await this.connect();
    const kp = this._keypair!;
    const signedMessage = createSignInMessage({
      ...input,
      domain: input.domain || window.location.host,
      address: kp.publicKey.toBase58(),
    });
    const signature = nacl.sign.detached(signedMessage, kp.secretKey);
    return {
      account: { address: kp.publicKey.toBase58(), publicKey: kp.publicKey.toBytes(), chains: [], features: [] },
      signedMessage,
      signature,
    };
  }
}
