/**
 * Devnet activity bot. Throwaway keypairs live in /tmp/nowcast-activity only.
 * Never commit them. Small mean-reverting ladder trades and tiny perp flips.
 *
 * Usage: node keeper/activity.mjs
 * Stops itself after ACTIVITY_MINUTES (default 90).
 */
import fs from "fs";
import path from "path";
import {
  Keypair,
  LAMPORTS_PER_SOL,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  BN,
  COMMON,
  ata,
  configPda,
  deployerPath,
  indexPda,
  loadKeypair,
  loadMarkets,
  makeProgram,
  positionPda,
  remainingStrikes,
  sharePda,
  strikePda,
  svaultPda,
  usdcPda,
  vaultPda,
} from "./lib.mjs";

const DIR = "/tmp/nowcast-activity";
const MINUTES = Number(process.env.ACTIVITY_MINUTES || 90);
const BOTS = 3;
fs.mkdirSync(DIR, { recursive: true });

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function log(msg) {
  const line = `${new Date().toISOString()} ${msg}`;
  console.log(line);
  fs.appendFileSync(path.join(DIR, "activity.log"), line + "\n");
}

function targetP(strikeScaled, meanScaled, sigma) {
  const z = (strikeScaled / 10000 - meanScaled / 10000) / sigma;
  const p = 1 / (1 + Math.exp(z));
  return Math.min(0.9, Math.max(0.1, p));
}

function loadOrCreate(i) {
  const file = path.join(DIR, `bot-${i}.json`);
  if (fs.existsSync(file)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
  const kp = Keypair.generate();
  fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)));
  fs.chmodSync(file, 0o600);
  return kp;
}

const deployer = loadKeypair(deployerPath());
const { connection } = makeProgram(deployer);
const markets = loadMarkets();
const bots = Array.from({ length: BOTS }, (_, i) => loadOrCreate(i));

async function fundSol(kp) {
  const bal = await connection.getBalance(kp.publicKey);
  if (bal > 0.08 * LAMPORTS_PER_SOL) return;
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: deployer.publicKey,
      toPubkey: kp.publicKey,
      lamports: Math.round(0.15 * LAMPORTS_PER_SOL),
    })
  );
  const sig = await sendAndConfirmTransaction(connection, tx, [deployer], { commitment: "confirmed" });
  log(`fund sol ${kp.publicKey.toBase58()} ${sig}`);
}

async function fundUsdc(kp) {
  const program = makeProgram(kp).program;
  const mint = usdcPda();
  const userAta = ata(kp.publicKey, mint);
  const sig = await program.methods
    .faucet(new BN(1_000_000_000))
    .accounts({
      user: kp.publicKey,
      config: configPda(),
      usdcMint: mint,
      userAta,
      ...COMMON,
    })
    .rpc();
  log(`faucet ${kp.publicKey.toBase58()} ${sig}`);
}

async function tradeOnce(kp) {
  const program = makeProgram(kp).program;
  const market = markets.markets[Math.floor(Math.random() * markets.markets.length)];
  const index = indexPda(market.symbol);
  const idx = await program.account.index.fetch(index);
  if (idx.status !== 0) {
    log(`skip ${market.symbol} status ${idx.status}`);
    return;
  }
  const strikes = [];
  for (let id = 0; id < market.count; id++) {
    const acc = await program.account.strike.fetch(strikePda(index, id));
    const y = Number(acc.yesReserve.toString());
    const n = Number(acc.noReserve.toString());
    strikes.push({ id, price: Number(acc.strikePrice.toString()), p: n / (y + n) });
  }
  let best = strikes[0];
  let bestGap = 0;
  for (const s of strikes) {
    const want = targetP(s.price, market.latest_scaled, market.sigma_pp);
    const gap = Math.abs(s.p - want);
    if (gap > bestGap) {
      best = { ...s, want };
      bestGap = gap;
    }
  }
  const usdc = (1 + Math.floor(Math.random() * 3)) * 1_000_000;
  const isYes = best.p < best.want;
  const strike = strikePda(index, best.id);
  const mint = usdcPda();
  const userAta = ata(kp.publicKey, mint);
  const buySig = await program.methods
    .buy(isYes, new BN(usdc))
    .accounts({
      user: kp.publicKey,
      config: configPda(),
      usdcMint: mint,
      index,
      strike,
      strikeVault: svaultPda(strike),
      share: sharePda(strike, kp.publicKey),
      userAta,
      ...COMMON,
    })
    .remainingAccounts(remainingStrikes(index, market.count))
    .rpc();
  log(`buy ${market.symbol} #${best.id} ${isYes ? "YES" : "NO"} ${usdc} ${buySig}`);

  if (Math.random() < 0.45) {
    const posKey = positionPda(index, kp.publicKey);
    const info = await connection.getAccountInfo(posKey);
    let open = false;
    if (info) {
      const pos = await program.account.position.fetch(posKey);
      open = pos.open === 1 && Number(pos.size.toString()) !== 0;
    }
    if (open) {
      const sig = await program.methods
        .closePosition()
        .accounts({
          user: kp.publicKey,
          config: configPda(),
          usdcMint: mint,
          index,
          position: posKey,
          userAta,
          vault: vaultPda(),
          ...COMMON,
        })
        .remainingAccounts(remainingStrikes(index, market.count))
        .rpc();
      log(`close ${market.symbol} ${sig}`);
    } else {
      const isLong = Math.random() < 0.5;
      const sig = await program.methods
        .openPosition(isLong, new BN(1_000_000), new BN(1_000_000))
        .accounts({
          user: kp.publicKey,
          config: configPda(),
          usdcMint: mint,
          index,
          position: posKey,
          userAta,
          vault: vaultPda(),
          ...COMMON,
        })
        .remainingAccounts(remainingStrikes(index, market.count))
        .rpc();
      log(`open ${isLong ? "long" : "short"} ${market.symbol} ${sig}`);
    }
  }
}

async function main() {
  log(`start ${BOTS} bots for ${MINUTES} min`);
  for (const kp of bots) {
    log(`bot ${kp.publicKey.toBase58()}`);
    await fundSol(kp);
    try {
      await fundUsdc(kp);
    } catch (e) {
      log(`faucet fail ${e.message?.split("\n")[0]}`);
    }
  }
  const end = Date.now() + MINUTES * 60 * 1000;
  let i = 0;
  while (Date.now() < end) {
    const kp = bots[i % bots.length];
    i++;
    try {
      await tradeOnce(kp);
    } catch (e) {
      log(`trade fail ${e.message?.split("\n")[0] || e}`);
    }
    const wait = 30000 + Math.floor(Math.random() * 25000);
    log(`sleep ${wait}ms`);
    await sleep(wait);
  }
  log("done");
}

main().catch((e) => {
  log(`fatal ${e.stack || e}`);
  process.exit(1);
});
