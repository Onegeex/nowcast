import * as anchor from "@coral-xyz/anchor";
import BN from "bn.js";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(__dirname, "..");
export const PROGRAM_ID = new PublicKey("EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE");
export const RPC = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
const RPCS = [RPC, "https://solana-devnet.api.onfinality.io/public", "https://devnet.rpcpool.com"].filter((v, i, a) => a.indexOf(v) === i);
let rpcCursor = 0;
const rpcFetch = async (_url, init) => {
  let last = null;
  for (let n = 0; n < RPCS.length; n++) {
    const url = RPCS[rpcCursor % RPCS.length];
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status !== 503) return res;
      last = res;
    } catch {
      last = null;
    }
    rpcCursor++;
    await new Promise((r) => setTimeout(r, 250 * (n + 1)));
  }
  return last || fetch(RPCS[0], init);
};
export { BN };

export function loadKeypair(p) {
  const resolved = p.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(resolved, "utf8"))));
}

export function deployerPath() {
  return process.env.SOLANA_KEYPAIR_PATH || path.join(os.homedir(), ".config/solana/id.json");
}

export function guardianPath() {
  return process.env.NOWCAST_GUARDIAN_KEYPAIR || path.join(os.homedir(), ".config/solana/nowcast-guardian.json");
}

export function symbolBytes(symbol) {
  if (symbol.length > 16) throw new Error(`symbol too long: ${symbol}`);
  const b = Buffer.alloc(16);
  b.write(symbol);
  return b;
}

export function isoBytes(iso3) {
  if (iso3.length !== 3) throw new Error(`iso3 must be 3 letters: ${iso3}`);
  return Buffer.from(iso3);
}

export function loadMarkets() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, "data/markets.json"), "utf8"));
}

export function loadIdl() {
  let p = path.join(ROOT, "target/idl/nowcast.json");
  if (!fs.existsSync(p)) p = path.join(ROOT, "web/public/idl/nowcast.json");
  if (!fs.existsSync(p)) throw new Error(`missing ${p}; run anchor build first`);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export function pda(seeds) {
  return PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
}

export function configPda() {
  return pda([Buffer.from("config")]);
}
export function usdcPda() {
  return pda([Buffer.from("usdc")]);
}
export function vaultPda() {
  return pda([Buffer.from("vault")]);
}
export function indexPda(symbol) {
  return pda([Buffer.from("index"), symbolBytes(symbol)]);
}
export function strikePda(index, id) {
  return pda([Buffer.from("strike"), index.toBuffer(), Buffer.from([id])]);
}
export function svaultPda(strike) {
  return pda([Buffer.from("svault"), strike.toBuffer()]);
}
export function sharePda(strike, owner) {
  return pda([Buffer.from("share"), strike.toBuffer(), owner.toBuffer()]);
}
export function positionPda(index, owner) {
  return pda([Buffer.from("position"), index.toBuffer(), owner.toBuffer()]);
}

export function remainingStrikes(index, count, writable = false) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({ pubkey: strikePda(index, i), isSigner: false, isWritable: writable });
  }
  return out;
}

export function makeProgram(keypair) {
  const connection = new Connection(RPC, { commitment: "confirmed", fetch: rpcFetch, disableRetryOnRateLimit: true });
  const wallet = new anchor.Wallet(keypair);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  const idl = loadIdl();
  idl.address = PROGRAM_ID.toBase58();
  let program;
  try {
    program = new anchor.Program(idl, provider);
  } catch {
    program = new anchor.Program(idl, PROGRAM_ID, provider);
  }
  return { connection, wallet, provider, program };
}

export function ata(owner, mint) {
  return getAssociatedTokenAddressSync(mint, owner, true);
}

export const COMMON = {
  tokenProgram: TOKEN_PROGRAM_ID,
  associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
  systemProgram: SystemProgram.programId,
};

export async function usdcBalance(connection, owner, mint) {
  const account = ata(owner, mint);
  const info = await connection.getAccountInfo(account);
  if (!info) return 0n;
  const data = Buffer.from(info.data);
  return data.readBigUInt64LE(64);
}

export function isqrt(n) {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

/** USDC in (base units) to move a 50/50 pool of size L toward survival probability p. */
export function dxForTarget(L, p) {
  const clamped = Math.min(0.96, Math.max(0.04, p));
  const PS = 1_000_000_000n;
  const ps = BigInt(Math.round(clamped * 1e9));
  const k = L * L;
  if (ps >= PS / 2n) {
    const nPrime = isqrt((k * ps) / (PS - ps));
    return { isYes: true, dx: nPrime > L ? nPrime - L : 0n };
  }
  const yPrime = isqrt((k * (PS - ps)) / ps);
  return { isYes: false, dx: yPrime > L ? yPrime - L : 0n };
}

export function survival(strikeScaled, meanScaled, sigmaPp) {
  const z = (strikeScaled / 10000 - meanScaled / 10000) / sigmaPp;
  return 1 / (1 + Math.exp(z));
}

export async function send(label, fn) {
  try {
    const sig = await fn();
    console.log(`ok  ${label}  ${sig}`);
    return sig;
  } catch (e) {
    const msg = e?.message || String(e);
    if (msg.includes("already in use") || msg.includes("already been processed")) {
      console.log(`skip ${label} (exists)`);
      return null;
    }
    console.error(`FAIL ${label}`);
    if (e?.logs) console.error(e.logs.join("\n"));
    throw e;
  }
}
