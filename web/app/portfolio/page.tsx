"use client";

import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import marketsDoc from "@/data/markets.json";
import { readMarkOnly, readPosition, useNowcast } from "@/lib/chain";
import { CONTRACT, fmtPct, fmtUsd, pnl } from "@/lib/math";
import Link from "next/link";

export default function PortfolioPage() {
  const { publicKey, connected } = useNowcast();
  const { connection } = useConnection();
  const [rows, setRows] = useState<{ iso: string; symbol: string; size: number; entry: number; mark: number; collateral: number; pnl: number }[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!publicKey) {
      setRows([]);
      return;
    }
    let stop = false;
    setLoading(true);
    (async () => {
      const next = [];
      for (const m of marketsDoc.markets) {
        const [pos, mark] = await Promise.all([
          readPosition(connection, m.symbol, publicKey),
          readMarkOnly(connection, m.symbol),
        ]);
        if (pos && mark != null) {
          next.push({
            iso: m.iso3,
            symbol: m.symbol,
            size: pos.size / CONTRACT,
            entry: pos.entry,
            mark,
            collateral: pos.collateral,
            pnl: pnl(pos.size, pos.entry, mark),
          });
        }
      }
      if (!stop) {
        setRows(next);
        setLoading(false);
      }
    })();
    return () => {
      stop = true;
    };
  }, [publicKey, connection]);

  const total = rows.reduce((s, r) => s + r.pnl, 0);

  return (
    <main className="wrap">
      <header className="term-head">
        <div>
          <div className="kicker">Portfolio</div>
          <h1>Open CPI risk</h1>
          <p className="lede">{connected ? "Marks and unrealized PnL across the four live ladders." : "Connect a devnet wallet. This page stays readable, and empty, until you do."}</p>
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
            {connected && !loading && rows.length === 0 ? <tr><td colSpan={6}>No open positions.</td></tr> : null}
          </tbody>
        </table>
      </section>
    </main>
  );
}
