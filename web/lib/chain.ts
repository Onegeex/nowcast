"use client";

import { AnchorProvider, Program, type Idl } from "@coral-xyz/anchor";
import BN from "bn.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PROGRAM_ID } from "./deployment";
import {
  configPda,
  indexPda,
  positionPda,
  sharePda,
  strikePda,
  svaultPda,
  usdcMintPda,
  vaultPda,
} from "./pda";

export type LadderRung = {
  id: number;
  strike: number;
  yes: number;
  no: number;
  probability: number;
  yesShares: number;
  noShares: number;
};

export type OnchainIndex = {
  symbol: string;
  status: number;
  mark: number;
  perp: number;
  latest: number;
  releaseTs: number;
  first: number;
  step: number;
  count: number;
  seeded: number;
  maxLeverage: number;
  baseMm: number;
  maxMm: number;
  ramp: number;
  challenge: number;
  proposed: number;
  proposeTs: number;
  disputed: number;
  settled: number;
  oracle: string;
  guardian: string;
  oiLong: number;
  oiShort: number;
};

export type OnchainPosition = {
  size: number;
  collateral: number;
  entry: number;
  open: boolean;
};

const COMMON = {
  tokenProgram: TOKEN_PROGRAM_ID,
  associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
  systemProgram: SystemProgram.programId,
};

function num(v: { toString(): string } | number): number {
  return typeof v === "number" ? v : Number(v.toString());
}

async function loadProgram(provider: AnchorProvider): Promise<any> {
  const res = await fetch("/idl/nowcast.json");
  if (!res.ok) throw new Error("Program IDL is not on this site yet");
  const idl = (await res.json()) as Idl & { address?: string };
  idl.address = PROGRAM_ID;
  return new Program(idl, provider);
}

export function useNowcast() {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();
  const { publicKey, connected } = useWallet();
  const [usdc, setUsdc] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ label: string; sig: string } | null>(null);

  const provider = useMemo(() => {
    if (!wallet) return null;
    return new AnchorProvider(connection, wallet, { commitment: "confirmed" });
  }, [wallet, connection]);

  const refreshBalance = useCallback(async () => {
    if (!publicKey) {
      setUsdc(null);
      return;
    }
    try {
      const mint = usdcMintPda();
      const ata = getAssociatedTokenAddressSync(mint, publicKey);
      const info = await connection.getAccountInfo(ata);
      if (!info) {
        setUsdc(0);
        return;
      }
      const bytes = new Uint8Array(info.data);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      setUsdc(Number(view.getBigUint64(64, true)));
    } catch {
      setUsdc(null);
    }
  }, [connection, publicKey]);

  useEffect(() => {
    refreshBalance();
  }, [refreshBalance]);

  const run = useCallback(
    async (label: string, fn: (program: any, owner: PublicKey) => Promise<string>) => {
      if (!provider || !publicKey) {
        setError("Connect a devnet wallet first");
        return;
      }
      setBusy(label);
      setError(null);
      setNotice(null);
      try {
        const program = await loadProgram(provider);
        const sig = await fn(program, publicKey);
        setNotice(sig);
        setReceipt({ label, sig });
        await refreshBalance();
      } catch (e: unknown) {
        const err = e as { message?: string; logs?: string[] };
        const log = err.logs?.find((l) => l.includes("Error") || l.includes("failed"));
        setError(log || err.message || "Transaction failed");
      } finally {
        setBusy(null);
      }
    },
    [provider, publicKey, refreshBalance]
  );

  const faucet = useCallback(
    () =>
      run("Test USDC", async (program, owner) => {
        const mint = usdcMintPda();
        return program.methods
          .faucet(new BN(1_000_000_000))
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            userAta: getAssociatedTokenAddressSync(mint, owner),
            ...COMMON,
          })
          .rpc();
      }),
    [run]
  );

  const readIndex = useCallback(
    async (symbol: string, count: number): Promise<{ index: OnchainIndex; rungs: LadderRung[] } | null> => {
      if (!provider) {
        const ro = new AnchorProvider(connection, dummyWallet(connection), { commitment: "confirmed" });
        return readWith(ro, symbol, count, null);
      }
      return readWith(provider, symbol, count, publicKey);
    },
    [provider, connection, publicKey]
  );

  const buy = useCallback(
    (symbol: string, count: number, id: number, isYes: boolean, usdcBase: number) =>
      run(isYes ? "Buy YES" : "Buy NO", async (program, owner) => {
        const index = indexPda(symbol);
        const strike = strikePda(index, id);
        const mint = usdcMintPda();
        const strikes = Array.from({ length: count }, (_, i) => ({
          pubkey: strikePda(index, i),
          isSigner: false,
          isWritable: false,
        }));
        return program.methods
          .buy(isYes, new BN(usdcBase))
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            index,
            strike,
            strikeVault: svaultPda(strike),
            share: sharePda(strike, owner),
            userAta: getAssociatedTokenAddressSync(mint, owner),
            ...COMMON,
          })
          .remainingAccounts(strikes)
          .rpc();
      }),
    [run]
  );

  const openPosition = useCallback(
    (symbol: string, count: number, isLong: boolean, size: number, collateral: number) =>
      run(isLong ? "Open long" : "Open short", async (program, owner) => {
        const index = indexPda(symbol);
        const mint = usdcMintPda();
        const strikes = Array.from({ length: count }, (_, i) => ({
          pubkey: strikePda(index, i),
          isSigner: false,
          isWritable: false,
        }));
        return program.methods
          .openPosition(isLong, new BN(size), new BN(collateral))
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            index,
            position: positionPda(index, owner),
            userAta: getAssociatedTokenAddressSync(mint, owner),
            vault: vaultPda(),
            ...COMMON,
          })
          .remainingAccounts(strikes)
          .rpc();
      }),
    [run]
  );

  const closePosition = useCallback(
    (symbol: string, count: number) =>
      run("Close position", async (program, owner) => {
        const index = indexPda(symbol);
        const mint = usdcMintPda();
        const strikes = Array.from({ length: count }, (_, i) => ({
          pubkey: strikePda(index, i),
          isSigner: false,
          isWritable: false,
        }));
        return program.methods
          .closePosition()
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            index,
            position: positionPda(index, owner),
            userAta: getAssociatedTokenAddressSync(mint, owner),
            vault: vaultPda(),
            ...COMMON,
          })
          .remainingAccounts(strikes)
          .rpc();
      }),
    [run]
  );

  const propose = useCallback(
    (symbol: string, scaled: number) =>
      run("Propose print", async (program, owner) => {
        const mint = usdcMintPda();
        return program.methods
          .proposeSettlement(new BN(scaled))
          .accounts({
            oracle: owner,
            config: configPda(),
            usdcMint: mint,
            index: indexPda(symbol),
            oracleAta: getAssociatedTokenAddressSync(mint, owner),
            vault: vaultPda(),
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();
      }),
    [run]
  );

  const dispute = useCallback(
    (symbol: string, scaled: number) =>
      run("Dispute print", async (program, owner) => {
        const mint = usdcMintPda();
        return program.methods
          .disputeSettlement(new BN(scaled))
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            index: indexPda(symbol),
            userAta: getAssociatedTokenAddressSync(mint, owner),
            vault: vaultPda(),
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();
      }),
    [run]
  );

  const finalize = useCallback(
    (symbol: string, proposer: PublicKey) =>
      run("Finalize", async (program, owner) => {
        const mint = usdcMintPda();
        return program.methods
          .finalizeSettlement()
          .accounts({
            cranker: owner,
            config: configPda(),
            usdcMint: mint,
            index: indexPda(symbol),
            proposerAta: getAssociatedTokenAddressSync(mint, proposer),
            vault: vaultPda(),
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .rpc();
      }),
    [run]
  );

  const claim = useCallback(
    (symbol: string, id: number) =>
      run("Claim", async (program, owner) => {
        const index = indexPda(symbol);
        const strike = strikePda(index, id);
        const mint = usdcMintPda();
        return program.methods
          .claim()
          .accounts({
            user: owner,
            config: configPda(),
            usdcMint: mint,
            index,
            strike,
            strikeVault: svaultPda(strike),
            share: sharePda(strike, owner),
            userAta: getAssociatedTokenAddressSync(mint, owner),
            ...COMMON,
          })
          .rpc();
      }),
    [run]
  );

  return {
    connected,
    publicKey,
    usdc,
    busy,
    error,
    notice,
    receipt,
    faucet,
    readIndex,
    buy,
    openPosition,
    closePosition,
    propose,
    dispute,
    finalize,
    claim,
    refreshBalance,
  };
}

function dummyWallet(connection: AnchorProvider["connection"]) {
  return {
    publicKey: new PublicKey(PROGRAM_ID),
    signTransaction: async <T,>(tx: T) => tx,
    signAllTransactions: async <T,>(tx: T[]) => tx,
    payer: undefined as never,
  } as unknown as AnchorProvider["wallet"];
  void connection;
}

async function readWith(
  provider: AnchorProvider,
  symbol: string,
  count: number,
  owner: PublicKey | null
): Promise<{ index: OnchainIndex; rungs: LadderRung[] } | null> {
  const program = await loadProgram(provider);
  const indexKey = indexPda(symbol);
  const info = await provider.connection.getAccountInfo(indexKey);
  if (!info) return null;
  const indexAcc = await program.account.index.fetch(indexKey);
  const cfg = await program.account.config.fetch(configPda());
  const rungs: LadderRung[] = [];
  const strikeKeys = Array.from({ length: count }, (_, id) => strikePda(indexKey, id));
  const strikeInfos = await provider.connection.getMultipleAccountsInfo(strikeKeys);
  for (let id = 0; id < count; id++) {
    const info = strikeInfos[id];
    if (!info) continue;
    const strike = program.coder.accounts.decode("strike", info.data) as {
      strikePrice: { toString(): string };
      yesReserve: { toString(): string };
      noReserve: { toString(): string };
    };
    const yes = num(strike.yesReserve);
    const no = num(strike.noReserve);
    let yesShares = 0;
    let noShares = 0;
    const strikeKey = strikeKeys[id];
    if (owner) {
      const shareKey = sharePda(strikeKey, owner);
      const shareInfo = await provider.connection.getAccountInfo(shareKey);
      if (shareInfo) {
        const share = await program.account.shareAccount.fetch(shareKey);
        yesShares = num(share.yesShares);
        noShares = num(share.noShares);
      }
    }
    rungs.push({
      id,
      strike: num(strike.strikePrice),
      yes,
      no,
      probability: yes + no === 0 ? 0.5 : no / (yes + no),
      yesShares,
      noShares,
    });
  }
  const raw = Uint8Array.from(indexAcc.symbol as number[]);
  return {
    index: {
      symbol: new TextDecoder().decode(raw).replace(/\0+$/, ""),
      status: indexAcc.status as number,
      mark: num(indexAcc.markPrice),
      perp: num(indexAcc.perpPrice),
      latest: num(indexAcc.latestPrint),
      releaseTs: num(indexAcc.releaseTs),
      first: num(indexAcc.firstStrike),
      step: num(indexAcc.step),
      count: indexAcc.strikeCount as number,
      seeded: indexAcc.seededStrikes as number,
      maxLeverage: indexAcc.maxLeverage as number,
      baseMm: indexAcc.baseMmBps as number,
      maxMm: indexAcc.maxMmBps as number,
      ramp: num(indexAcc.rampSeconds),
      challenge: num(indexAcc.challengeWindow),
      proposed: num(indexAcc.proposedPrint),
      proposeTs: num(indexAcc.proposeTs),
      disputed: num(indexAcc.disputedPrint),
      settled: num(indexAcc.settledPrint),
      oracle: (cfg.oracle as PublicKey).toBase58(),
      guardian: (cfg.guardian as PublicKey).toBase58(),
      oiLong: num(indexAcc.oiLong),
      oiShort: num(indexAcc.oiShort),
    },
    rungs,
  };
}

/** Marks for many indexes in a few getMultipleAccounts calls (100 accounts per call). */
export async function readMarksBatch(connection: AnchorProvider["connection"], symbols: string[]): Promise<Record<string, number>> {
  const provider = new AnchorProvider(connection, dummyWallet(connection), { commitment: "confirmed" });
  const program = await loadProgram(provider);
  const out: Record<string, number> = {};
  for (let i = 0; i < symbols.length; i += 50) {
    const chunk = symbols.slice(i, i + 50);
    let infos: Awaited<ReturnType<typeof connection.getMultipleAccountsInfo>>;
    try {
      infos = await connection.getMultipleAccountsInfo(chunk.map((s) => indexPda(s)));
    } catch {
      continue;
    }
    infos.forEach((info, j) => {
      if (!info) return;
      try {
        const acc = program.coder.accounts.decode("index", info.data) as { markPrice: Parameters<typeof num>[0] };
        out[chunk[j]] = num(acc.markPrice);
      } catch {}
    });
  }
  return out;
}

export async function readMarkOnly(connection: AnchorProvider["connection"], symbol: string): Promise<number | null> {
  const provider = new AnchorProvider(connection, dummyWallet(connection), { commitment: "confirmed" });
  const program = await loadProgram(provider);
  const key = indexPda(symbol);
  const info = await connection.getAccountInfo(key);
  if (!info) return null;
  const indexAcc = await program.account.index.fetch(key);
  return num(indexAcc.markPrice);
}

/** Every open position the wallet holds, with each market's mark, in a handful of getMultipleAccounts calls. */
export async function readPositionsBatch(
  connection: AnchorProvider["connection"],
  symbols: string[],
  owner: PublicKey
): Promise<{ symbol: string; position: OnchainPosition; mark: number }[]> {
  const provider = new AnchorProvider(connection, dummyWallet(connection), { commitment: "confirmed" });
  const program = await loadProgram(provider);
  const out: { symbol: string; position: OnchainPosition; mark: number }[] = [];
  const held: string[] = [];
  const posBySymbol: Record<string, OnchainPosition> = {};
  for (let i = 0; i < symbols.length; i += 50) {
    const chunk = symbols.slice(i, i + 50);
    const infos = await connection.getMultipleAccountsInfo(chunk.map((s) => positionPda(indexPda(s), owner)));
    infos.forEach((info, j) => {
      if (!info) return;
      try {
        const pos = program.coder.accounts.decode("position", info.data) as { open: boolean; size: Parameters<typeof num>[0]; collateral: Parameters<typeof num>[0]; entryPrice: Parameters<typeof num>[0] };
        if (!pos.open) return;
        posBySymbol[chunk[j]] = { size: num(pos.size), collateral: num(pos.collateral), entry: num(pos.entryPrice), open: true };
        held.push(chunk[j]);
      } catch {}
    });
  }
  if (!held.length) return out;
  const marks = await readMarksBatch(connection, held);
  for (const s of held) if (marks[s] != null) out.push({ symbol: s, position: posBySymbol[s], mark: marks[s] });
  return out;
}

export async function readPosition(
  connection: AnchorProvider["connection"],
  symbol: string,
  owner: PublicKey
): Promise<OnchainPosition | null> {
  const provider = new AnchorProvider(connection, dummyWallet(connection), { commitment: "confirmed" });
  const program = await loadProgram(provider);
  const key = positionPda(indexPda(symbol), owner);
  const info = await connection.getAccountInfo(key);
  if (!info) return null;
  const pos = await program.account.position.fetch(key);
  if (!pos.open) return null;
  return {
    size: num(pos.size),
    collateral: num(pos.collateral),
    entry: num(pos.entryPrice),
    open: true,
  };
}
