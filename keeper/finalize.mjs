/**
 * Finalize an unchallenged proposal after the challenge window.
 * Usage: node keeper/finalize.mjs US_CPI_YOY
 */
import { COMMON, ata, configPda, deployerPath, indexPda, loadKeypair, makeProgram, usdcPda, vaultPda } from "./lib.mjs";

const [symbol] = process.argv.slice(2);
if (!symbol) {
  console.error("usage: node keeper/finalize.mjs SYMBOL");
  process.exit(1);
}
const cranker = loadKeypair(deployerPath());
const { program } = makeProgram(cranker);
const index = indexPda(symbol);
const usdcMint = usdcPda();
const idx = await program.account.index.fetch(index);
const proposer = idx.proposer;
const sig = await program.methods
  .finalizeSettlement()
  .accounts({
    cranker: cranker.publicKey,
    config: configPda(),
    usdcMint,
    index,
    proposerAta: ata(proposer, usdcMint),
    vault: vaultPda(),
    tokenProgram: COMMON.tokenProgram,
  })
  .rpc();
const after = await program.account.index.fetch(index);
console.log(`finalized ${symbol} print ${(Number(after.settledPrint.toString()) / 10000).toFixed(2)}% status ${after.status}  ${sig}`);
