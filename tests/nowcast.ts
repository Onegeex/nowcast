import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import BN from "bn.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";

const PROGRAM_ID = new PublicKey("EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE");

function pda(seeds: Buffer[]) {
  return PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
}
function sym(s: string) {
  const b = Buffer.alloc(16);
  b.write(s);
  return b;
}

describe("nowcast", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.nowcast as Program;
  const payer = provider.wallet.publicKey;
  const config = pda([Buffer.from("config")]);
  const usdcMint = pda([Buffer.from("usdc")]);
  const vault = pda([Buffer.from("vault")]);
  const guardian = Keypair.generate();
  const common = {
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
  };

  const symbol = sym("TEST_CPI");
  const index = pda([Buffer.from("index"), symbol]);
  const strike = (id: number) => pda([Buffer.from("strike"), index.toBuffer(), Buffer.from([id])]);
  const svault = (id: number) => pda([Buffer.from("svault"), strike(id).toBuffer()]);
  const remaining = () =>
    [0, 1, 2].map((id) => ({ pubkey: strike(id), isSigner: false, isWritable: false }));

  it("initializes, trades the ladder, and opens a perp", async () => {
    const info = await provider.connection.getAccountInfo(config);
    if (!info) {
      await program.methods
        .initialize(payer, guardian.publicKey)
        .accounts({ payer, config, usdcMint, vault, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
        .rpc();
    }
    const ata = getAssociatedTokenAddressSync(usdcMint, payer);
    await program.methods
      .faucet(new BN(1_000_000_000))
      .accounts({ user: payer, config, usdcMint, userAta: ata, ...common })
      .rpc();

    const exists = await provider.connection.getAccountInfo(index);
    if (!exists) {
      const now = Math.floor(Date.now() / 1000);
      await program.methods
        .createIndex(Array.from(symbol), Buffer.from("USA"), new BN(37400), new BN(now + 86400), new BN(34000), new BN(1000), 3, 5, 1000, 5000, new BN(259200), new BN(60))
        .accounts({ authority: payer, config, index, systemProgram: SystemProgram.programId })
        .rpc();
      for (let id = 0; id < 3; id++) {
        await program.methods
          .initStrike(id)
          .accounts({
            authority: payer,
            config,
            index,
            strike: strike(id),
            strikeVault: svault(id),
            usdcMint,
            tokenProgram: TOKEN_PROGRAM_ID,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
        await program.methods
          .seedStrike(new BN(50_000_000))
          .accounts({
            authority: payer,
            config,
            usdcMint,
            index,
            strike: strike(id),
            strikeVault: svault(id),
            authorityAta: ata,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();
      }
    }

    await program.methods.crankMark().accounts({ index }).remainingAccounts(remaining()).rpc();
    const before = await program.account.index.fetch(index);
    const share = pda([Buffer.from("share"), strike(0).toBuffer(), payer.toBuffer()]);
    await program.methods
      .buy(true, new BN(5_000_000))
      .accounts({
        user: payer,
        config,
        usdcMint,
        index,
        strike: strike(0),
        strikeVault: svault(0),
        share,
        userAta: ata,
        ...common,
      })
      .remainingAccounts(remaining())
      .rpc();
    const after = await program.account.index.fetch(index);
    expect(Number(after.markPrice.toString())).to.be.greaterThan(Number(before.markPrice.toString()));

    await program.methods
      .depositInsurance(new BN(200_000_000))
      .accounts({ user: payer, config, usdcMint, userAta: ata, vault, tokenProgram: TOKEN_PROGRAM_ID })
      .rpc();

    const size = new BN(10_000_000);
    const collateral = new BN(4_000_000);
    await program.methods
      .openPosition(true, size, collateral)
      .accounts({
        user: payer,
        config,
        usdcMint,
        index,
        position: pda([Buffer.from("position"), index.toBuffer(), payer.toBuffer()]),
        userAta: ata,
        vault,
        ...common,
      })
      .remainingAccounts(remaining())
      .rpc();
    const pos = await program.account.position.fetch(pda([Buffer.from("position"), index.toBuffer(), payer.toBuffer()]));
    expect(Number(pos.size.toString())).to.equal(10_000_000);

    await program.methods
      .closePosition()
      .accounts({
        user: payer,
        config,
        usdcMint,
        index,
        position: pda([Buffer.from("position"), index.toBuffer(), payer.toBuffer()]),
        userAta: ata,
        vault,
        ...common,
      })
      .remainingAccounts(remaining())
      .rpc();
    const closed = await program.account.position.fetch(pda([Buffer.from("position"), index.toBuffer(), payer.toBuffer()]));
    expect(closed.open).to.equal(0);
  });

  it("freezes settlement when disputed, then the guardian resolves", async () => {
    const symD = sym("DISP_CPI");
    const indexD = pda([Buffer.from("index"), symD]);
    const strikeD = (id: number) => pda([Buffer.from("strike"), indexD.toBuffer(), Buffer.from([id])]);
    const now = Math.floor(Date.now() / 1000);
    const ata = getAssociatedTokenAddressSync(usdcMint, payer);
    if (!(await provider.connection.getAccountInfo(indexD))) {
      await program.methods
        .createIndex(Array.from(symD), Buffer.from("USA"), new BN(37400), new BN(now - 10), new BN(34000), new BN(1000), 1, 5, 1000, 5000, new BN(3600), new BN(60))
        .accounts({ authority: payer, config, index: indexD, systemProgram: SystemProgram.programId })
        .rpc();
      await program.methods
        .initStrike(0)
        .accounts({
          authority: payer,
          config,
          index: indexD,
          strike: strikeD(0),
          strikeVault: pda([Buffer.from("svault"), strikeD(0).toBuffer()]),
          usdcMint,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
    }
    await program.methods
      .faucet(new BN(1_000_000_000))
      .accounts({ user: payer, config, usdcMint, userAta: ata, ...common })
      .rpc();
    const proposerAta = ata;
    await program.methods
      .proposeSettlement(new BN(38100))
      .accounts({
        oracle: payer,
        config,
        usdcMint,
        index: indexD,
        oracleAta: proposerAta,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
    try {
      await program.methods
        .finalizeSettlement()
        .accounts({
          cranker: payer,
          config,
          usdcMint,
          index: indexD,
          proposerAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();
      expect.fail("finalize before the window should fail");
    } catch (e) {
      expect(String(e)).to.match(/TooEarly|Error/);
    }
    await program.methods
      .disputeSettlement(new BN(36000))
      .accounts({
        user: payer,
        config,
        usdcMint,
        index: indexD,
        userAta: ata,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .rpc();
    const frozen = await program.account.index.fetch(indexD);
    expect(frozen.status).to.equal(2);
    try {
      await program.methods
        .finalizeSettlement()
        .accounts({
          cranker: payer,
          config,
          usdcMint,
          index: indexD,
          proposerAta,
          vault,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .rpc();
      expect.fail("finalize while disputed should fail");
    } catch (e) {
      expect(String(e)).to.match(/MarketFrozen|Error/);
    }
    await program.methods
      .resolveDispute(new BN(38100))
      .accounts({
        guardian: guardian.publicKey,
        config,
        usdcMint,
        index: indexD,
        proposerAta,
        disputerAta: ata,
        vault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([guardian])
      .rpc();
    const settled = await program.account.index.fetch(indexD);
    expect(settled.status).to.equal(3);
    expect(Number(settled.settledPrint.toString())).to.equal(38100);
    expect(Number(settled.markPrice.toString())).to.equal(38100);
  });
});
