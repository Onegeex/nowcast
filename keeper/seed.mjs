/**
 * Seed devnet ladders from data/markets.json and data/countries.json.
 * Safe to re-run: existing indexes and seeded strikes are left in place.
 * A strike still priced at 50/50 gets one trade toward the liquidity prior.
 *
 * The prior is centered on the latest official print. It is not a forecast.
 */
import { PublicKey } from "@solana/web3.js";
import {
  BN,
  COMMON,
  ROOT,
  ata,
  configPda,
  deployerPath,
  dxForTarget,
  guardianPath,
  indexPda,
  loadKeypair,
  loadMarkets,
  makeProgram,
  remainingStrikes,
  send,
  sharePda,
  strikePda,
  survival,
  svaultPda,
  symbolBytes,
  usdcBalance,
  usdcPda,
  vaultPda,
} from "./lib.mjs";
import fs from "fs";
import path from "path";

const SEED = 100_000_000n; // 100 test USDC of 50/50 inventory per strike
const VAULT_TARGET = 8_000_000_000n; // 8,000 test USDC of perp insurance
const FAUCET = new BN(1_000_000_000);

const deployer = loadKeypair(deployerPath());
const guardian = loadKeypair(guardianPath());
const { connection, program } = makeProgram(deployer);
const cfg = loadMarkets();
const countries = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries.json"), "utf8")).countries;
const byIso = Object.fromEntries(countries.map((c) => [c.iso3, c]));

const config = configPda();
const usdcMint = usdcPda();
const vault = vaultPda();

async function ensureSol() {
  let lamports = await connection.getBalance(deployer.publicKey);
  for (let i = 0; i < 6 && lamports < 2_000_000_000; i++) {
    try {
      const sig = await connection.requestAirdrop(deployer.publicKey, 1_000_000_000);
      await connection.confirmTransaction(sig, "confirmed");
      console.log("airdrop", sig);
    } catch (e) {
      console.log("airdrop attempt failed:", e.message?.split("\n")[0] || e);
      await new Promise((r) => setTimeout(r, 2000));
    }
    lamports = await connection.getBalance(deployer.publicKey);
  }
  console.log(`deployer SOL: ${(lamports / 1e9).toFixed(3)}  ${deployer.publicKey.toBase58()}`);
  if (lamports < 500_000_000) throw new Error("not enough devnet SOL; retry airdrop later");
}

async function ensureConfig() {
  const info = await connection.getAccountInfo(config);
  if (info) {
    console.log("config exists", config.toBase58());
    return;
  }
  await send("initialize", () =>
    program.methods
      .initialize(deployer.publicKey, guardian.publicKey)
      .accounts({
        payer: deployer.publicKey,
        config,
        usdcMint,
        vault,
        tokenProgram: COMMON.tokenProgram,
        systemProgram: COMMON.systemProgram,
      })
      .rpc()
  );
}

async function faucetUntil(minBase) {
  const ownerAta = ata(deployer.publicKey, usdcMint);
  let guard = 0;
  while ((await usdcBalance(connection, deployer.publicKey, usdcMint)) < minBase) {
    if (guard++ > 40) throw new Error("faucet loop exceeded");
    await send(`faucet ${guard}`, () =>
      program.methods
        .faucet(FAUCET)
        .accounts({
          user: deployer.publicKey,
          config,
          usdcMint,
          userAta: ownerAta,
          ...COMMON,
        })
        .rpc()
    );
  }
}

function baseAccounts(index, strike) {
  return {
    user: deployer.publicKey,
    authority: deployer.publicKey,
    config,
    usdcMint,
    index,
    strike,
    strikeVault: svaultPda(strike),
    authorityAta: ata(deployer.publicKey, usdcMint),
    userAta: ata(deployer.publicKey, usdcMint),
    share: PublicKey.default,
    vault,
    ...COMMON,
  };
}

async function seedMarket(m) {
  const country = byIso[m.iso3];
  if (!country) throw new Error(`missing country ${m.iso3}`);
  if (country.latest_inflation_yoy == null) throw new Error(`no print for ${m.iso3}`);
  const scaled = Math.round(country.latest_inflation_yoy * 10000);
  if (scaled !== m.latest_scaled) {
    throw new Error(`${m.iso3} markets.json latest ${m.latest_scaled} != countries.json ${scaled}`);
  }
  const index = indexPda(m.symbol);
  const info = await connection.getAccountInfo(index);
  if (!info) {
    await send(`create ${m.symbol}`, () =>
      program.methods
        .createIndex(
          [...symbolBytes(m.symbol)],
          [...Buffer.from(m.iso3)],
          new BN(m.latest_scaled),
          new BN(m.release_ts),
          new BN(m.first_scaled),
          new BN(m.step_scaled),
          m.count,
          cfg.max_leverage,
          cfg.base_mm_bps,
          cfg.max_mm_bps,
          new BN(cfg.ramp_seconds),
          new BN(cfg.challenge_window_seconds)
        )
        .accounts({
          authority: deployer.publicKey,
          config,
          index,
          systemProgram: COMMON.systemProgram,
        })
        .rpc()
    );
  } else {
    console.log(`index exists ${m.symbol} ${index.toBase58()}`);
  }

  // Create and fund every strike before any trade. A buy recomputes the mark
  // from the whole ladder, so missing strikes fail closed.
  for (let id = 0; id < m.count; id++) {
    const strike = strikePda(index, id);
    if (!(await connection.getAccountInfo(strike))) {
      await send(`init strike ${m.symbol} #${id}`, () =>
        program.methods
          .initStrike(id)
          .accounts({
            authority: deployer.publicKey,
            config,
            index,
            strike,
            strikeVault: svaultPda(strike),
            usdcMint,
            tokenProgram: COMMON.tokenProgram,
            systemProgram: COMMON.systemProgram,
          })
          .rpc()
      );
    }
    const strikeAcc = await program.account.strike.fetch(strike);
    const yes = BigInt(strikeAcc.yesReserve.toString());
    if (yes === 0n) {
      await faucetUntil(SEED);
      await send(`seed ${m.symbol} #${id}`, () =>
        program.methods
          .seedStrike(new BN(SEED.toString()))
          .accounts({
            authority: deployer.publicKey,
            config,
            usdcMint,
            index,
            strike,
            strikeVault: svaultPda(strike),
            authorityAta: ata(deployer.publicKey, usdcMint),
            tokenProgram: COMMON.tokenProgram,
          })
          .rpc()
      );
    }
  }
  for (let id = 0; id < m.count; id++) {
    const strike = strikePda(index, id);
    const after = await program.account.strike.fetch(strike);
    const y = Number(after.yesReserve.toString());
    const n = Number(after.noReserve.toString());
    const p = n / (y + n);
    if (Math.abs(p - 0.5) < 0.02) {
      const strikePrice = m.first_scaled + id * m.step_scaled;
      const target = survival(strikePrice, m.latest_scaled, m.sigma_pp);
      const { isYes, dx } = dxForTarget(BigInt(after.yesReserve.toString()), target);
      if (dx > 0n) {
        await faucetUntil(dx);
        const share = sharePda(strike, deployer.publicKey);
        await send(`prior ${m.symbol} #${id} p→${target.toFixed(2)}`, () =>
          program.methods
            .buy(isYes, new BN(dx.toString()))
            .accounts({
              user: deployer.publicKey,
              config,
              usdcMint,
              index,
              strike,
              strikeVault: svaultPda(strike),
              share,
              userAta: ata(deployer.publicKey, usdcMint),
              ...COMMON,
            })
            .remainingAccounts(remainingStrikes(index, m.count))
            .rpc()
        );
      }
    }
  }

  await send(`crank ${m.symbol}`, () =>
    program.methods
      .crankMark()
      .accounts({ index })
      .remainingAccounts(remainingStrikes(index, m.count))
      .rpc()
  );
  const idx = await program.account.index.fetch(index);
  console.log(
    `${m.symbol} mark ${(Number(idx.markPrice.toString()) / 10000).toFixed(3)}%  perp ${(Number(idx.perpPrice.toString()) / 10000).toFixed(3)}%`
  );
}

async function ensureVault() {
  const balInfo = await connection.getTokenAccountBalance(vault).catch(() => null);
  const have = balInfo ? BigInt(balInfo.value.amount) : 0n;
  if (have >= VAULT_TARGET) {
    console.log(`vault already ${balInfo.value.uiAmountString} USDC`);
    return;
  }
  const need = VAULT_TARGET - have;
  await faucetUntil(need);
  await send("deposit insurance", () =>
    program.methods
      .depositInsurance(new BN(need.toString()))
      .accounts({
        user: deployer.publicKey,
        config,
        usdcMint,
        userAta: ata(deployer.publicKey, usdcMint),
        vault,
        tokenProgram: COMMON.tokenProgram,
      })
      .rpc()
  );
}

async function main() {
  console.log("guardian", guardian.publicKey.toBase58());
  await ensureSol();
  await ensureConfig();
  for (const m of cfg.markets) {
    await seedMarket(m);
  }
  await ensureVault();
  const deployment = {
    cluster: "devnet",
    programId: program.programId.toBase58(),
    usdcMint: usdcMint.toBase58(),
    config: config.toBase58(),
    vault: vault.toBase58(),
    authority: deployer.publicKey.toBase58(),
    oracle: deployer.publicKey.toBase58(),
    guardian: guardian.publicKey.toBase58(),
    markets: cfg.markets.map((m) => ({
      symbol: m.symbol,
      iso3: m.iso3,
      index: indexPda(m.symbol).toBase58(),
      releaseTs: m.release_ts,
    })),
  };
  const out = path.join(ROOT, "web/lib/deployment.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(deployment, null, 2) + "\n");
  console.log("wrote", out);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
