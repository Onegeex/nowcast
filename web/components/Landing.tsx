"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import marketsDoc from "@/data/markets.json";
import centroids from "@/data/centroids.json";
import { readMarksBatch } from "@/lib/chain";
import { LadderPreview } from "./LadderPreview";
import { useConnection } from "@solana/wallet-adapter-react";
import { countdown, fmtPct } from "@/lib/math";
import deployment from "@/lib/deployment.json";
import { flagEmoji, heatHex, type Country } from "@/lib/types";
import { HowItWorks } from "./HowItWorks";
import { InflationGlobe } from "./InflationGlobe";
import { Num } from "./Num";

const cents = centroids as { iso3: string; iso2: string }[];
const iso2 = new Map(cents.map((c) => [c.iso3, c.iso2]));

export function Landing({ countries, generatedAt }: { countries: Country[]; generatedAt: string }) {
  const { connection } = useConnection();
  const [marks, setMarks] = useState<Record<string, number>>({});
  const [now, setNow] = useState<number | null>(null);
  const tapeRef = useRef<HTMLDivElement>(null);

  // Ticker speed in pixels per second, so it reads the same however many markets (and however long the labels) there are.
  useEffect(() => {
    const el = tapeRef.current;
    if (!el) return;
    const PX_PER_SEC = 90;
    const apply = () => {
      const loop = el.scrollWidth / 2;
      if (loop > 0) el.style.animationDuration = `${Math.round(loop / PX_PER_SEC)}s`;
    };
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let stop = false;
    async function pull() {
      const live = marketsDoc.markets.filter((m) => m.trading);
      let bySymbol: Record<string, number> = {};
      try {
        bySymbol = await readMarksBatch(connection, live.map((m) => m.symbol));
      } catch {
        return;
      }
      if (stop) return;
      const next: Record<string, number> = {};
      for (const m of live) if (bySymbol[m.symbol] != null) next[m.iso3] = bySymbol[m.symbol];
      if (Object.keys(next).length) setMarks(next);
    }
    pull();
    const id = setInterval(pull, 25000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [connection]);

  const ranked = [...countries].filter((c) => c.latest_inflation_yoy != null).sort((a, b) => (b.latest_inflation_yoy || 0) - (a.latest_inflation_yoy || 0));
  const worst = ranked.slice(0, 8);
  const maxY = Math.log1p(worst[0]?.latest_inflation_yoy || 1);
  const liveMarkets = marketsDoc.markets.filter((m) => m.trading);
  const nowSec = (now ?? Date.now()) / 1000;
  const nextRelease = [...liveMarkets].filter((m) => m.release_ts > nowSec).sort((a, b) => a.release_ts - b.release_ts)[0] ?? liveMarkets[0];
  const seeded =
    marketsDoc.markets.reduce((s, m) => s + m.count * marketsDoc.seed_usdc, 0) + marketsDoc.vault_usdc;
  const us = countries.find((c) => c.iso3 === "USA");
  const usMark = marks.USA;

  const tape = [...liveMarkets, ...liveMarkets];

  return (
    <main className="wrap">
      <section className="hero">
        <div>
          <div className="kicker">Devnet perpetual · test funds</div>
          <h1>Hedge the cost of living before the print.</h1>
          <p className="lede">
            Prediction markets as a continuous oracle for a number that doesn&apos;t trade. CPI arrives once a month; a perp
            needs a price every slot. Nowcast turns the next official release into a ladder of yes/no markets, and the
            expected value of that ladder is the perp&apos;s live mark.
          </p>
          <div className="hero-actions">
            <Link className="btn" href="/country/USA">
              Trade US CPI
            </Link>
            <Link className="btn ghost" href="/country/NGA">
              Nigeria desk
            </Link>
          </div>
          <div className="live-chip">
            <div>
              <span>US mark</span>
              <b>{usMark != null ? <Num value={usMark / 10000} suffix="%" /> : "…"}</b>
            </div>
            <div>
              <span>Last official</span>
              <b className="num">{us?.latest_inflation_yoy ?? "—"}%</b>
            </div>
            <div>
              <span>US print in</span>
              <b className="num">{now == null ? "—" : countdown((liveMarkets.find((m) => m.iso3 === "USA") ?? nextRelease).release_ts, now)}</b>
            </div>
          </div>
        </div>
        <InflationGlobe countries={countries} />
      </section>

      <div className="tape" aria-hidden>
        <div className="tape-track" ref={tapeRef}>
          {tape.map((m, i) => {
            const c = countries.find((x) => x.iso3 === m.iso3);
            const mark = marks[m.iso3];
            return (
              <span key={m.symbol + i}>
                {flagEmoji(iso2.get(m.iso3))} {c?.name}{" "}
                <b className="num">{mark != null ? `${fmtPct(mark)}%` : "…"}</b>
                <span style={{ color: "var(--muted)" }}> · {now == null ? "—" : countdown(m.release_ts, now)}</span>
              </span>
            );
          })}
        </div>
      </div>

      <section className="stats">
        <div className="stat">
          <span>Markets live · settled on chain</span>
          <strong className="num">{marketsDoc.markets.filter((m) => m.trading).length} · {marketsDoc.markets.filter((m) => !m.trading).length}</strong>
        </div>
        <div className="stat">
          <span>Seeded test liquidity</span>
          <strong className="num">${seeded.toLocaleString()}</strong>
        </div>
        <div className="stat">
          <span>Economies tracked (data)</span>
          <strong className="num">{countries.length}</strong>
        </div>
        <div className="stat">
          <span>Next release</span>
          <strong className="num" style={{ fontSize: 22 }}>{now == null ? "—" : countdown(nextRelease.release_ts, now)}</strong>
        </div>
      </section>

      <LadderPreview />

      <section className="section">
        <h2 className="display">Where prices hurt most</h2>
        <p className="chart-note" style={{ marginBottom: 10 }}>Latest official prints. Each country with a live ladder opens its desk; use the market list on any desk to search all of them.</p>
        <div className="board">
          {worst.map((c, i) => (
            <Link key={c.iso3} href={`/country/${c.iso3}`}>
              <span className="num" style={{ color: "var(--muted)" }}>{String(i + 1).padStart(2, "0")}</span>
              <span>
                {flagEmoji(iso2.get(c.iso3))} {c.name}
                <div className="bar" style={{ marginTop: 6 }}>
                  <i style={{ width: `${Math.max(8, (Math.log1p(c.latest_inflation_yoy || 0) / maxY) * 100)}%`, background: heatHex(c.latest_inflation_yoy) }} />
                </div>
              </span>
              <b className="num">{c.latest_inflation_yoy}%</b>
              <span className="hide-sm" style={{ color: "var(--muted)", fontSize: 12 }}>{c.latest_inflation_period}</span>
            </Link>
          ))}
        </div>
      </section>

      <HowItWorks />
      <footer className="site">
        Dataset generated {generatedAt}. Figures are the latest official prints in the attached file, not forecasts.
        Seeded liquidity is the devnet inventory from the keeper ({marketsDoc.seed_usdc} test USDC per strike plus a {marketsDoc.vault_usdc.toLocaleString()} USDC perp vault), not a mainnet TVL.
        <div className="links">
          <a href="https://github.com/Onegeex/nowcast" target="_blank" rel="noreferrer">GitHub</a>{" · "}
          <a href={`https://explorer.solana.com/address/${deployment.programId}?cluster=devnet`} target="_blank" rel="noreferrer">Program {deployment.programId.slice(0, 4)}…{deployment.programId.slice(-4)} (devnet)</a>
        </div>
      </footer>
    </main>
  );
}
