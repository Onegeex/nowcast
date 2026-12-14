/**
 * Permissionless ladder shaper. Uses a throwaway devnet trader key (no authority needed):
 * test SOL from the devnet airdrop (or a manual transfer), test USDC from the program faucet.
 * Trades every strike toward a smooth, non-increasing survival curve, then leaves a trail of
 * small two-sided trades so the mark chart and trade tape have history.
 *
 * Usage: node keeper/shape.mjs            (key kept at ~/.nowcast/shaper.json, never in the repo)
 * Env:   SHAPE_ROUNDS (default 25) small trades after shaping
 */
import fs from "fs";
import os from "os";
import path from "path";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  BN, COMMON, ata, configPda, indexPda, isqrt, loadMarkets, makeProgram, positionPda,
  remainingStrikes, sharePda, strikePda, svaultPda, usdcBalance, usdcPda, vaultPda,
} from "./lib.mjs";

const DIR = path.join(os.homedir(), ".nowcast");
fs.mkdirSync(DIR, { recursive: true });
const KEY = path.join(DIR, "shaper.json");
let kp;
if (fs.existsSync(KEY)) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEY, "utf8"))));
else {
  kp = Keypair.generate();
  fs.writeFileSync(KEY, JSON.stringify(Array.from(kp.secretKey)));
  fs.chmodSync(KEY, 0o600);
}
const { connection, program } = makeProgram(kp);
const mint = usdcPda();
const userAta = ata(kp.publicKey, mint);
const markets = loadMarkets();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Centre of the target curve per market (scaled, 10000 = 1pp). US leans toward the
// ~4.13% arithmetic case noted in countries.json; others sit on the latest print.
const CENTRE = {};

function survival(k, mean, sigmaPp) {
  const z = (k / 10000 - mean / 10000) / sigmaPp;
  return Math.min(0.95, Math.max(0.05, 1 / (1 + Math.exp(z))));
}

async function ensureSol() {
  let bal = await connection.getBalance(kp.publicKey);
  console.log(`trader ${kp.publicKey.toBase58()}  SOL ${bal / LAMPORTS_PER_SOL}`);
  for (let i = 0; i < 3 && bal < 0.3 * LAMPORTS_PER_SOL; i++) {
    try {
      const sig = await connection.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, "confirmed");
    } catch (e) {
      console.log(`airdrop failed: ${e.message?.split("\n")[0]}`);
      await sleep(3000);
    }
    bal = await connection.getBalance(kp.publicKey);
  }
  if (bal < 0.05 * LAMPORTS_PER_SOL) {
    console.log(`NEED_SOL: send ~0.5 devnet SOL to ${kp.publicKey.toBase58()} then rerun`);
    process.exit(2);
  }
}

async function faucet(times) {
  for (let i = 0; i < times; i++) {
    await program.methods.faucet(new BN(1_000_000_000))
      .accounts({ user: kp.publicKey, config: configPda(), usdcMint: mint, userAta, ...COMMON }).rpc();
  }
  console.log(`USDC ${(Number(await usdcBalance(connection, kp.publicKey, mint)) / 1e6).toFixed(2)}`);
}

async function buy(m, index, id, isYes, usdc) {
  const strike = strikePda(index, id);
  return program.methods.buy(isYes, new BN(usdc))
    .accounts({
      user: kp.publicKey, config: configPda(), usdcMint: mint, index, strike,
      strikeVault: svaultPda(strike), share: sharePda(strike, kp.publicKey), userAta, ...COMMON,
    })
    .remainingAccounts(remainingStrikes(index, m.count)).rpc();
}

async function readStrike(index, id) {
  const a = await program.account.strike.fetch(strikePda(index, id));
  const y = BigInt(a.yesReserve.toString());
  const n = BigInt(a.noReserve.toString());
  return { y, n, p: Number(n) / Number(y + n), k: Number(a.strikePrice.toString()) };
}

/** Exact constant-product size to move P(YES)=n/(y+n) to target p. */
function sizeFor(y, n, p) {
  const PS = 1_000_000_000n;
  const ps = BigInt(Math.round(p * 1e9));
  const k = y * n;
  if (Number(n) / Number(y + n) < p) {
    const newNo = isqrt((k * ps) / (PS - ps));
    return { isYes: true, dx: newNo > n ? newNo - n : 0n };
  }
  const newYes = isqrt((k * (PS - ps)) / ps);
  return { isYes: false, dx: newYes > y ? newYes - y : 0n };
}

async function topUp() {
  const bal = Number(await usdcBalance(connection, kp.publicKey, mint));
  if (bal < 600_000_000) await faucet(2);
}

async function shapeMarket(m) {
  if (m.trading === false) return;
  await topUp();
  const index = indexPda(m.symbol);
  const idx = await program.account.index.fetch(index);
  if (idx.status !== 0) return console.log(`skip ${m.symbol} status ${idx.status}`);
  const mean = CENTRE[m.symbol] ?? m.latest_scaled;
  for (let id = 0; id < m.count; id++) {
    const s = await readStrike(index, id);
    const want = survival(s.k, mean, m.sigma_pp);
    if (Math.abs(s.p - want) < 0.015) continue;
    const { isYes, dx } = sizeFor(s.y, s.n, want);
    if (dx < 100_000n) continue;
    try {
      const sig = await buy(m, index, id, isYes, dx.toString());
      console.log(`${m.symbol} #${id} ${(s.k / 10000).toFixed(2)}%  ${(s.p * 100).toFixed(1)}c -> ${(want * 100).toFixed(1)}c  ${isYes ? "YES" : "NO"} ${(Number(dx) / 1e6).toFixed(2)} USDC  ${sig.slice(0, 12)}`);
    } catch (e) {
      console.log(`fail ${m.symbol} #${id}: ${e.message?.split("\n")[0]}`);
    }
  }
}

async function perpFlip(m, index) {
  const pos = positionPda(index, kp.publicKey);
  const info = await connection.getAccountInfo(pos);
  let open = false;
  if (info) {
    const p = await program.account.position.fetch(pos);
    open = p.open === 1 && Number(p.size.toString()) !== 0;
  }
  const accts = { user: kp.publicKey, config: configPda(), usdcMint: mint, index, position: pos, userAta, vault: vaultPda(), ...COMMON };
  if (open) return program.methods.closePosition().accounts(accts).remainingAccounts(remainingStrikes(index, m.count)).rpc();
  // 2 contracts with 2 USDC collateral (100%) clears even the 50% release-day maintenance.
  return program.methods.openPosition(Math.random() < 0.5, new BN(2_000_000), new BN(2_000_000))
    .accounts(accts).remainingAccounts(remainingStrikes(index, m.count)).rpc();
}

async function tape(rounds) {
  for (let r = 0; r < rounds; r++) {
    const m = markets.markets[r % markets.markets.length];
    const index = indexPda(m.symbol);
    try {
      const idx = await program.account.index.fetch(index);
      if (idx.status !== 0) continue;
      const mean = CENTRE[m.symbol] ?? m.latest_scaled;
      const id = Math.floor(Math.random() * m.count);
      const s = await readStrike(index, id);
      const want = survival(s.k, mean, m.sigma_pp);
      const isYes = Math.random() < 0.5 ? s.p < want : Math.random() < 0.5;
      const usdc = 1_000_000 + Math.floor(Math.random() * 3_000_000);
      const sig = await buy(m, index, id, isYes, usdc);
      console.log(`tape ${m.symbol} #${id} ${isYes ? "YES" : "NO"} ${(usdc / 1e6).toFixed(2)} ${sig.slice(0, 12)}`);
      if (r % 3 === 0) {
        const s2 = await perpFlip(m, index);
        console.log(`perp ${m.symbol} ${s2.slice(0, 12)}`);
      }
    } catch (e) {
      console.log(`tape fail ${m.symbol}: ${e.message?.split("\n")[0]}`);
    }
    await sleep(1500);
  }
}

await ensureSol();
await faucet(3);
const only = process.env.SHAPE_ONLY ? new Set(process.env.SHAPE_ONLY.split(",")) : null;
let n = 0;
for (const m of markets.markets) {
  if (only && !only.has(m.symbol)) continue;
  try { await shapeMarket(m); } catch (e) { console.log(`market fail ${m.symbol}: ${e.message?.split("\n")[0]}`); }
  if (++n % 10 === 0) console.log(`progress ${n}/${markets.markets.length}`);
}
const rounds = Number(process.env.SHAPE_ROUNDS || 0);
if (rounds) await tape(rounds);
console.log("done");
