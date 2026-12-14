"use client";

import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import marketsDoc from "@/data/markets.json";
import { readPositionsBatch, useNowcast } from "@/lib/chain";
import { CONTRACT, fmtPct, fmtUsd, pnl } from "@/lib/math";
import Link from "next/link";

export default function PortfolioPage() {
  const { publicKey, connected } = useNowcast();
  const { connection } = useConnection();
  const [rows, setRows] = useState<{ iso: string; symbol: string; size: number; entry: number; mark: number; collateral: number; pnl: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!publicKey) {
      setRows([]);
      setLoading(false);
      return;
    }
    let stop = false;
    setLoading(true);
    setError(false);
    (async () => {
      let next: typeof rows = [];
      let failed = false;
      try {
        const found = await readPositionsBatch(connection, marketsDoc.markets.map((m) => m.symbol), publicKey);
        next = found.map(({ symbol, position, mark }) => ({
          iso: marketsDoc.markets.find((m) => m.symbol === symbol)?.iso3 || "",
          symbol,
          size: position.size / CONTRACT,
          entry: position.entry,
          mark,
          collateral: position.collateral,
          pnl: pnl(position.size, position.entry, mark),
        }));
      } catch {
        failed = true;
      }
      if (!stop) {
        setRows(next);
        setError(failed);
        setLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
  }, [publicKey, connection, attempt]);

  const total = rows.reduce((s, r) => s + r.pnl, 0);

  return (
    <main className="wrap">
      <header className="term-head">
        <div>
          <div className="kicker">Portfolio</div>
          <h1>Open CPI risk</h1>
          <p className="lede">{connected ? "Marks and unrealized PnL across every ladder you hold." : "Connect a devnet wallet. This page stays readable, and empty, until you do."}</p>
        </div>
        <div className="figures">
          <div>
            <span>Unrealized</span>
            <b className={total >= 0 ? "up" : "down"}>{connected ? fmtUsd(total) : "—"}</b>
          </div>
        </div>
      </header>
      <section className="panel">
        {loading ? <div className="skel" style={{ height: 120 }} /> : null}
        {!connected ? <p className="chart-note">Read-only until a wallet connects.</p> : null}
        {error ? <p className="chart-note">Couldn't reach devnet just now. <button className="ladder-toggle" onClick={() => setAttempt((n) => n + 1)}>Try again</button></p> : null}
        <table className="ladder">
          <thead>
            <tr><th>Market</th><th>Size</th><th>Entry</th><th>Mark</th><th>Collateral</th><th>PnL</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.symbol}>
                <td><Link href={`/country/${r.iso}`}>{r.symbol}</Link></td>
                <td className="num">{r.size}</td>
                <td className="num">{fmtPct(r.entry)}%</td>
                <td className="num">{fmtPct(r.mark)}%</td>
                <td className="num">{fmtUsd(r.collateral)}</td>
                <td className={r.pnl >= 0 ? "up" : "down"}>{fmtUsd(r.pnl)}</td>
              </tr>
            ))}
            {connected && !loading && !error && rows.length === 0 ? <tr><td colSpan={6}>No open positions.</td></tr> : null}
          </tbody>
        </table>
      </section>
    </main>
  );
}
