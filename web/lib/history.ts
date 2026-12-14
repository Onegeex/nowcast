import { BorshCoder, EventParser, type Idl } from "@coral-xyz/anchor";
import { Connection, PublicKey } from "@solana/web3.js";
import { PROGRAM_ID } from "./deployment";
import { usdcMintPda } from "./pda";

export type TradeRow = {
  sig: string;
  time: number;
  kind: string;
  price: number;
  size: number;
};

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type ChainHistory = {
  candles: Record<"1m" | "5m" | "1h", Candle[]>;
  trades: TradeRow[];
  prices: number[];
  change24h: number | null;
  volume24h: number;
};

function asNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "bigint") return Number(v);
  if (v && typeof v === "object" && "toNumber" in v && typeof (v as { toNumber: () => number }).toNumber === "function") {
    try {
      return (v as { toNumber: () => number }).toNumber();
    } catch {
      const s = (v as { toString: () => string }).toString();
      return /^[0-9]+$/.test(s) ? Number(s) : parseInt(s, 16);
    }
  }
  return NaN;
}

const PROGRAM = new PublicKey(PROGRAM_ID);
const cache = new Map<string, { at: number; data: ChainHistory }>();
const LS = "nowcast-hist-v1";

export function peekHistory(index: string): ChainHistory | null {
  for (const [key, hit] of cache) if (key.startsWith(index)) return hit.data;
  if (typeof window === "undefined") return null;
  try {
    const all = JSON.parse(localStorage.getItem(LS) || "{}") as Record<string, ChainHistory>;
    return all[index] || null;
  } catch {
    return null;
  }
}

function remember(index: string, data: ChainHistory) {
  if (typeof window === "undefined") return;
  try {
    const all = JSON.parse(localStorage.getItem(LS) || "{}") as Record<string, ChainHistory>;
    all[index] = data;
    localStorage.setItem(LS, JSON.stringify(all));
  } catch {
    /* ignore quota */
  }
}

function bucket(t: number, sec: number) {
  return Math.floor(t / sec) * sec;
}

function candlesFrom(points: { time: number; price: number; volume: number }[], sec: number): Candle[] {
  const map = new Map<number, Candle>();
  for (const p of points) {
    const t = bucket(p.time, sec);
    const c = map.get(t);
    if (!c) map.set(t, { time: t, open: p.price, high: p.price, low: p.price, close: p.price, volume: p.volume });
    else {
      c.high = Math.max(c.high, p.price);
      c.low = Math.min(c.low, p.price);
      c.close = p.price;
      c.volume += p.volume;
    }
  }
  return [...map.values()].sort((a, b) => a.time - b.time);
}

function usdcSpent(meta: { preTokenBalances?: Bal[]; postTokenBalances?: Bal[] } | null, mint: string) {
  if (!meta) return 0;
  const pre = meta.preTokenBalances || [];
  const post = meta.postTokenBalances || [];
  let spent = 0;
  for (const row of post) {
    if (row.mint !== mint) continue;
    const before = pre.find((p) => p.accountIndex === row.accountIndex);
    const delta = Number(row.uiTokenAmount.amount) - Number(before?.uiTokenAmount.amount || 0);
    if (delta < 0) spent += -delta;
  }
  return spent / 1_000_000;
}

type Bal = { accountIndex: number; mint: string; uiTokenAmount: { amount: string } };

export async function fetchHistory(connection: Connection, index: string, limit = 28): Promise<ChainHistory> {
  const key = `${index}:${limit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 20000) return hit.data;
  const idl = (await (await fetch("/idl/nowcast.json")).json()) as Idl;
  const coder = new BorshCoder(idl);
  const parser = new EventParser(PROGRAM, coder);
  const mint = usdcMintPda().toBase58();
  const sigs = (await connection.getSignaturesForAddress(new PublicKey(index), { limit })).filter((s) => s.blockTime && !s.err);
  const points: { time: number; price: number; volume: number }[] = [];
  const trades: TradeRow[] = [];
  const ordered = [...sigs].reverse();
  for (let i = 0; i < ordered.length; i += 8) {
    const batch = ordered.slice(i, i + 8);
    const txs = await Promise.all(
      batch.map((sig) =>
        connection
          .getTransaction(sig.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })
          .catch(() => null)
      )
    );
    await new Promise((r) => setTimeout(r, 120));
    batch.forEach((sig, j) => {
      const tx = txs[j];
      if (!tx?.meta?.logMessages || !sig.blockTime) return;
      const logs = tx.meta.logMessages;
      const events = [...parser.parseLogs(logs)];
      const mark = events.find((e) => e.name === "MarkUpdated");
      const opened = events.find((e) => e.name === "PositionOpened");
      const closed = events.find((e) => e.name === "PositionClosed");
      const raw = mark ? asNum((mark.data as { mark_price: unknown }).mark_price) : NaN;
      const price = Number.isFinite(raw) ? raw / 10000 : null;
      const spent = usdcSpent(tx.meta as never, mint);
      let kind = "";
      if (logs.some((l) => l.includes("Instruction: Buy"))) kind = "LADDER";
      else if (logs.some((l) => l.includes("Instruction: Sell"))) kind = "SELL";
      else if (opened) {
        const size = asNum((opened.data as { size: unknown }).size);
        kind = size >= 0 ? "LONG" : "SHORT";
      } else if (closed || logs.some((l) => l.includes("Instruction: ClosePosition"))) kind = "CLOSE";
      if (price != null) points.push({ time: sig.blockTime, price, volume: spent });
      if (kind && price != null) {
        const size = opened ? Math.abs(asNum((opened.data as { size: unknown }).size)) / 1_000_000 : spent;
        trades.push({ sig: sig.signature, time: sig.blockTime, kind, price, size });
      }
    });
  }
  const dayAgo = Math.floor(Date.now() / 1000) - 86400;
  const inDay = points.filter((p) => p.time >= dayAgo);
  const first = inDay[0] || points[0];
  const last = points[points.length - 1];
  const data: ChainHistory = {
    candles: {
      "1m": candlesFrom(points, 60),
      "5m": candlesFrom(points, 300),
      "1h": candlesFrom(points, 3600),
    },
    trades: trades.slice(-40).reverse(),
    prices: points.map((p) => p.price),
    change24h: first && last ? last.price - first.price : null,
    volume24h: inDay.reduce((s, p) => s + p.volume, 0),
  };
  cache.set(key, { at: Date.now(), data });
  remember(index, data);
  return data;
}
