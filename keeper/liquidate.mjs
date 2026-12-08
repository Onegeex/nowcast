/**
 * Permissionless keeper: liquidate positions whose equity is under maintenance.
 * Usage: node keeper/liquidate.mjs
 */
import { PublicKey } from "@solana/web3.js";
import {
  COMMON,
  ata,
  configPda,
  deployerPath,
  indexPda,
  loadKeypair,
  loadMarkets,
  makeProgram,
  remainingStrikes,
  send,
  usdcPda,
  vaultPda,
} from "./lib.mjs";

const PRICE = 10000;
const keeper = loadKeypair(deployerPath());
const { connection, program } = makeProgram(keeper);
const cfg = loadMarkets();

function num(x) {
  return Number(x.toString());
}

function maintenanceBps(now, release, ramp, base, maxb) {
  if (ramp <= 0 || now >= release) return maxb;
  const left = release - now;
  if (left >= ramp) return base;
  return Math.floor(base + ((maxb - base) * (ramp - left)) / ramp);
}

async function main() {
  const positions = await program.account.position.all();
  const now = Math.floor(Date.now() / 1000);
  let sent = 0;
  for (const row of positions) {
    const pos = row.account;
    if (!pos.open || num(pos.size) === 0) continue;
    const indexKey = pos.index;
    const index = await program.account.index.fetch(indexKey);
    if (index.status !== 0 && index.status !== 1) continue;
    const size = num(pos.size);
    const abs = Math.abs(size);
    const mark = num(index.markPrice);
    const entry = num(pos.entryPrice);
    const collateral = num(pos.collateral);
    const pnl = Math.trunc((size * (mark - entry)) / PRICE);
    const equity = collateral + pnl;
    const mm = maintenanceBps(now, num(index.releaseTs), num(index.rampSeconds), index.baseMmBps, index.maxMmBps);
    const required = Math.floor((abs * mm) / 10000);
    const symbol = Buffer.from(index.symbol).toString("utf8").replace(/\0+$/, "");
    console.log(`${symbol} ${pos.owner.toBase58().slice(0, 4)} equity ${equity} required ${required}`);
    if (equity >= required) continue;
    const market = cfg.markets.find((m) => m.symbol === symbol);
    const count = market ? market.count : index.strikeCount;
    await send(`liquidate ${symbol} ${pos.owner.toBase58()}`, () =>
      program.methods
        .liquidate()
        .accounts({
          liquidator: keeper.publicKey,
          config: configPda(),
          usdcMint: usdcPda(),
          index: indexKey,
          position: row.publicKey,
          liquidatorAta: ata(keeper.publicKey, usdcPda()),
          vault: vaultPda(),
          ...COMMON,
        })
        .remainingAccounts(remainingStrikes(indexKey, count))
        .rpc()
    );
    sent++;
  }
  console.log(`liquidation attempts sent: ${sent}`);
  if (connection) {
    /* connection kept for the provider */
  }
}

main().catch((e) => {
  console.error(e?.logs ? e.logs.join("\n") : e);
  process.exit(1);
});
