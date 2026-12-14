/**
 * Idempotent seeder. Skips indexes that already exist and are fully seeded.
 * Finishes a half-built ladder. Stops before the deployer falls through 0.4 SOL.
 *
 * SOLANA_RPC=https://api.devnet.solana.com node keeper/seed-all.mjs
 */
import fs from "fs";
import path from "path";
import { Transaction } from "@solana/web3.js";
import { buildMarkets, PRIORITY } from "./build-markets.mjs";
import {
  BN, COMMON, ROOT, ata, configPda, deployerPath, guardianPath, indexPda, loadKeypair,
  makeProgram, remainingStrikes, strikePda, svaultPda, symbolBytes, usdcBalance, usdcPda, vaultPda,
} from "./lib.mjs";

const RESERVE = 400_000_000n;
const RENT = { index: 1_668_600n, strike: 679_800n, vault: 754_475n, fee: 120_000n };
const costOf = (count, haveIndex) => (haveIndex ? 0n : RENT.index) + BigInt(count) * (RENT.strike + RENT.vault) + RENT.fee;

const deployer = loadKeypair(deployerPath());
const guardian = loadKeypair(guardianPath());
const { connection, program } = makeProgram(deployer);
const doc = buildMarkets();
const config = configPda();
const usdcMint = usdcPda();

function ordered(markets) {
  const rank = new Map(PRIORITY.map((iso, i) => [iso, i]));
  return markets.slice().sort((a, b) => {
    const roll = (b.settled_symbol ? 1 : 0) - (a.settled_symbol ? 1 : 0);
    if (roll) return roll;
    const ra = rank.has(a.iso3) ? rank.get(a.iso3) : 500;
    const rb = rank.has(b.iso3) ? rank.get(b.iso3) : 500;
    if (ra !== rb) return ra - rb;
    return Math.abs(b.latest_scaled) - Math.abs(a.latest_scaled);
  });
}

async function sendTx(label, ixs) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const tx = new Transaction().add(...ixs);
      const sig = await connection.sendTransaction(tx, [deployer]);
      const start = Date.now();
      while (Date.now() - start < 40000) {
        const st = await connection.getSignatureStatuses([sig]);
        const v = st.value[0];
        if (v?.err) throw new Error(JSON.stringify(v.err));
        if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) {
          console.log(`ok ${label} ${sig}`);
          return sig;
        }
        await new Promise((r) => setTimeout(r, 800));
      }
      throw new Error("confirm timeout");
    } catch (e) {
      const msg = e?.message || String(e);
      if (/already in use|already been processed/.test(msg)) {
        console.log(`skip ${label}`);
        return null;
      }
      if (attempt === 4) throw e;
      await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    }
  }
}

async function faucet(minBase) {
  let guard = 0;
  while ((await usdcBalance(connection, deployer.publicKey, usdcMint)) < minBase) {
    if (guard++ > 6) throw new Error("faucet loop");
    const ix = await program.methods.faucet(new BN(1_000_000_000)).accounts({
      user: deployer.publicKey, config, usdcMint, userAta: ata(deployer.publicKey, usdcMint), ...COMMON,
    }).instruction();
    await sendTx(`faucet ${guard}`, [ix]);
  }
}

async function seedOne(m) {
  const index = indexPda(m.symbol);
  if (!(await connection.getAccountInfo(index))) {
    const ix = await program.methods.createIndex(
      [...symbolBytes(m.symbol)], [...Buffer.from(m.iso3)], new BN(m.latest_scaled), new BN(m.release_ts),
      new BN(m.first_scaled), new BN(m.step_scaled), m.count, doc.max_leverage, doc.base_mm_bps, doc.max_mm_bps,
      new BN(doc.ramp_seconds), new BN(doc.challenge_window_seconds)
    ).accounts({ authority: deployer.publicKey, config, index, systemProgram: COMMON.systemProgram }).instruction();
    await sendTx(`create ${m.symbol}`, [ix]);
  }
  const missingInit = [];
  const missingSeed = [];
  for (let id = 0; id < m.count; id++) {
    const strike = strikePda(index, id);
    const info = await connection.getAccountInfo(strike);
    if (!info) missingInit.push(id);
    else {
      const acc = await program.account.strike.fetch(strike);
      if (BigInt(acc.yesReserve.toString()) === 0n) missingSeed.push(id);
    }
  }
  for (let i = 0; i < missingInit.length; i += 3) {
    const ids = missingInit.slice(i, i + 3);
    const ixs = [];
    for (const id of ids) {
      const strike = strikePda(index, id);
      ixs.push(await program.methods.initStrike(id).accounts({
        authority: deployer.publicKey, config, index, strike, strikeVault: svaultPda(strike),
        usdcMint, tokenProgram: COMMON.tokenProgram, systemProgram: COMMON.systemProgram,
      }).instruction());
    }
    await sendTx(`init ${m.symbol} ${ids.join(",")}`, ixs);
  }
  const seedBase = BigInt(Math.round((m.seed_usdc || 40) * 1_000_000));
  const seedIds = [...new Set(missingInit.concat(missingSeed))];
  if (seedIds.length) await faucet(seedBase * BigInt(seedIds.length));
  for (let i = 0; i < seedIds.length; i += 3) {
    const ids = seedIds.slice(i, i + 3);
    const ixs = [];
    for (const id of ids) {
      const strike = strikePda(index, id);
      const acc = await program.account.strike.fetch(strike).catch(() => null);
      if (acc && BigInt(acc.yesReserve.toString()) > 0n) continue;
      ixs.push(await program.methods.seedStrike(new BN(seedBase.toString())).accounts({
        authority: deployer.publicKey, config, usdcMint, index, strike, strikeVault: svaultPda(strike),
        authorityAta: ata(deployer.publicKey, usdcMint), tokenProgram: COMMON.tokenProgram,
      }).instruction());
    }
    if (ixs.length) await sendTx(`seed ${m.symbol} ${ids.join(",")}`, ixs);
  }
  const idx = await program.account.index.fetch(index);
  if (Number(idx.seededStrikes) >= m.count && Number(idx.status) === 0) {
    const ix = await program.methods.crankMark().accounts({ index }).remainingAccounts(remainingStrikes(index, m.count)).instruction();
    await sendTx(`crank ${m.symbol}`, [ix]);
  }
  const after = await program.account.index.fetch(index);
  console.log(`${m.iso3} ${m.symbol} mark ${(Number(after.markPrice.toString()) / 10000).toFixed(3)} seeded ${after.seededStrikes}`);
}

function writeDeployment(live) {
  const deployment = {
    cluster: "devnet",
    programId: program.programId.toBase58(),
    usdcMint: usdcMint.toBase58(),
    config: config.toBase58(),
    vault: (awaitVault()),
    authority: deployer.publicKey.toBase58(),
    oracle: deployer.publicKey.toBase58(),
    guardian: guardian.publicKey.toBase58(),
    markets: live.map((m) => ({ symbol: m.symbol, iso3: m.iso3, index: indexPda(m.symbol).toBase58(), releaseTs: m.release_ts })),
  };
  fs.writeFileSync(path.join(ROOT, "web/lib/deployment.json"), JSON.stringify(deployment));
}
function awaitVault() { return vaultPda().toBase58(); }

async function main() {
  const markets = ordered(doc.markets);
  const bal0 = BigInt(await connection.getBalance(deployer.publicKey));
  console.log(JSON.stringify({
    sol: Number(bal0) / 1e9,
    markets: markets.length,
    solPerNew7: Number(costOf(7, false)) / 1e9,
    reserve: 0.4,
  }));
  const skipped = [];
  const live = [];
  for (const m of markets) {
    let info;
    let bal;
    try {
      info = await connection.getAccountInfo(indexPda(m.symbol));
      bal = BigInt(await connection.getBalance(deployer.publicKey));
    } catch (e) {
      console.error(`rpc ${m.symbol} ${(e.message || e).slice(0, 120)}`);
      skipped.push(m.iso3);
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }
    let seededCount = 0;
    if (info) {
      try {
        const idx = await program.account.index.fetch(indexPda(m.symbol));
        seededCount = Number(idx.seededStrikes);
        if (seededCount >= m.count) {
          live.push(m);
          continue;
        }
      } catch { /* finish it */ }
    }
    const cost = costOf(m.count - seededCount, !!info);
    if (bal < RESERVE + cost) {
      skipped.push(m.iso3);
      continue;
    }
    let ok = false;
    for (let attempt = 0; attempt < 5 && !ok; attempt++) {
      try {
        await seedOne(m);
        ok = true;
        live.push(m);
      } catch (e) {
        console.error(`retry ${m.symbol} ${attempt + 1} ${(e.message || String(e)).split("\n")[0].slice(0, 160)}`);
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
      }
    }
    if (!ok) skipped.push(m.iso3);
    if (live.length % 5 === 0) writeDeployment(live);
  }
  // Anything whose index exists counts, including ones we skipped past because they were done.
  const allLive = [];
  for (const m of markets) {
    const info = await connection.getAccountInfo(indexPda(m.symbol)).catch(() => null);
    if (info) allLive.push(m);
  }
  writeDeployment(allLive);
  const left = BigInt(await connection.getBalance(deployer.publicKey));
  const missing = markets.filter((m) => !allLive.find((x) => x.symbol === m.symbol));
  const more = missing.reduce((s, m) => s + costOf(m.count, false), 0n);
  console.log(JSON.stringify({
    live: allLive.length,
    skipped: [...new Set(skipped)].length,
    solRemaining: Number(left) / 1e9,
    stillUnseeded: missing.length,
    additionalSolNeeded: Number(more) / 1e9,
  }));
}

main().catch((e) => { console.error(e); process.exit(1); });
