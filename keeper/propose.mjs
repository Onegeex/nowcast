/**
 * Authorized oracle posts a CPI print after the release timestamp.
 * Usage: node keeper/propose.mjs US_CPI_YOY 3.81
 * The number is a percentage point print (3.81 means 3.81% YoY), not a guess
 * from this script. Pass the official figure when the statistics office publishes it.
 */
import { BN, COMMON, ata, configPda, deployerPath, indexPda, loadKeypair, makeProgram, usdcPda, vaultPda } from "./lib.mjs";

const [symbol, raw] = process.argv.slice(2);
if (!symbol || !raw) {
  console.error("usage: node keeper/propose.mjs SYMBOL PRINT_PERCENT");
  process.exit(1);
}
const printPct = Number(raw);
if (!Number.isFinite(printPct)) {
  console.error("print must be a number, for example 3.81");
  process.exit(1);
}
const scaled = Math.round(printPct * 10000);
const oracle = loadKeypair(deployerPath());
const { program } = makeProgram(oracle);
const index = indexPda(symbol);
const usdcMint = usdcPda();

const sig = await program.methods
  .proposeSettlement(new BN(scaled))
  .accounts({
    oracle: oracle.publicKey,
    config: configPda(),
    usdcMint,
    index,
    oracleAta: ata(oracle.publicKey, usdcMint),
    vault: vaultPda(),
    tokenProgram: COMMON.tokenProgram,
  })
  .rpc();
console.log(`proposed ${symbol} = ${printPct}% (${scaled})  ${sig}`);
