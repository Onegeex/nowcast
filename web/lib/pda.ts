import { PublicKey } from "@solana/web3.js";
import { PROGRAM_ID } from "./deployment";

const PID = new PublicKey(PROGRAM_ID);

export function symbolBytes(symbol: string): Uint8Array {
  if (symbol.length > 16) throw new Error("symbol");
  const b = new Uint8Array(16);
  b.set(new TextEncoder().encode(symbol).subarray(0, 16));
  return b;
}

function find(seeds: Uint8Array[]): PublicKey {
  return PublicKey.findProgramAddressSync(seeds, PID)[0];
}

const u8 = (s: string) => new TextEncoder().encode(s);

export function configPda() {
  return find([u8("config")]);
}
export function usdcMintPda() {
  return find([u8("usdc")]);
}
export function vaultPda() {
  return find([u8("vault")]);
}
export function indexPda(symbol: string) {
  return find([u8("index"), symbolBytes(symbol)]);
}
export function strikePda(index: PublicKey, id: number) {
  return find([u8("strike"), index.toBytes(), Uint8Array.of(id)]);
}
export function svaultPda(strike: PublicKey) {
  return find([u8("svault"), strike.toBytes()]);
}
export function sharePda(strike: PublicKey, owner: PublicKey) {
  return find([u8("share"), strike.toBytes(), owner.toBytes()]);
}
export function positionPda(index: PublicKey, owner: PublicKey) {
  return find([u8("position"), index.toBytes(), owner.toBytes()]);
}

export function programId() {
  return PID;
}
