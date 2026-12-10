"use client";

import { useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import marketsDoc from "@/data/markets.json";
import centroids from "@/data/centroids.json";
import { readPosition, useNowcast, type LadderRung, type OnchainIndex, type OnchainPosition } from "@/lib/chain";
import {
  CONTRACT,
  PRICE_SCALE,
  countdown,
  fmtPct,
  fmtUsd,
  liquidationPrice,
  clampSurvival,
  expectedPrice,
  maintenanceBps,
  pnl,
} from "@/lib/math";
import deployment from "@/lib/deployment.json";
import { fetchHistory, type ChainHistory } from "@/lib/history";
import { readMarkOnly } from "@/lib/chain";
import { flagEmoji, type Country } from "@/lib/types";
import { CandleChart } from "./CandleChart";
import { DistributionChart } from "./DistributionChart";
import { Num } from "./Num";
import { Toasts } from "./Toasts";

type MarketCfg = (typeof marketsDoc.markets)[number];
const iso2 = new Map((centroids as { iso3: string; iso2: string }[]).map((c) => [c.iso3, c.iso2]));
const STATUS = ["Trading", "Print proposed", "Disputed · frozen", "Settled"];

function Spark({ values }: { values?: number[] }) {
  if (!values || values.length < 2) return <svg className="spark" viewBox="0 0 72 20" aria-hidden />;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const d = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 72;
      const y = 18 - ((v - min) / (max - min || 1)) * 16;
      return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg className="spark" viewBox="0 0 72 20" aria-hidden>
      <path d={d} fill="none" stroke={up ? "#3ee0a2" : "#ff5d73"} strokeWidth="1.6" />
    </svg>
  );
}

const LADDER_SHOWN = 5;
// Official prints published after release, shown until the oracle proposes them on chain.
const OFFICIAL: Record<string, { value: number; source: string }> = {
  US_CPI_YOY: { value: 37000, source: "BLS CPI-U, 12-month NSA, released Dec 10 2026" },
};

export function MarketTerminal({ country, market }: { country: Country; market: MarketCfg }) {
  const chain = useNowcast();
  const { connection } = useConnection();
  const [index, setIndex] = useState<OnchainIndex | null>(null);
  const [rungs, setRungs] = useState<LadderRung[]>([]);
  const [position, setPosition] = useState<OnchainPosition | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [side, setSide] = useState<"long" | "short">("long");
  const [contracts, setContracts] = useState(5);
  const [leverage, setLeverage] = useState(marketsDoc.max_leverage);
  const [ticket, setTicket] = useState(10);
  const [printInput, setPrintInput] = useState(country.latest_inflation_yoy?.toFixed(2) || "");
  const [tf, setTf] = useState<"1m" | "5m" | "1h">("1m");
  const [view, setView] = useState<"chart" | "dist">("chart");
  const [tab, setTab] = useState<"pos" | "hold" | "trades" | "settle">("trades");
  const [hist, setHist] = useState<ChainHistory | null>(null);
  const [histFailed, setHistFailed] = useState(false);
  const [switchMarks, setSwitchMarks] = useState<Record<string, number>>({});
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const [histLoading, setHistLoading] = useState(true);
  const [sheet, setSheet] = useState(false);

  async function reload() {
    try {
      const data = await chain.readIndex(market.symbol, market.count);
      if (!data) {
        setMissing(true);
        setIndex(null);
      } else {
        setMissing(false);
        setIndex(data.index);
        setRungs(data.rungs);
      }
      if (chain.publicKey) setPosition(await readPosition(connection, market.symbol, chain.publicKey));
      else setPosition(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/not found|does not exist|AccountNotFound/i.test(msg)) setMissing(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
    setNow(Date.now());
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => reload(), 20000);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.symbol, chain.publicKey, chain.notice]);

  useEffect(() => {
    let stop = false;
    const addr = deployment.markets.find((m) => m.symbol === market.symbol)?.index;
    async function load() {
      if (!addr) return;
      try {
        const data = await fetchHistory(connection, addr, 16);
        if (!stop) {
          setHist(data);
          setHistFailed(false);
          setHistLoading(false);
        }
      } catch {
        if (!stop) {
          setHistFailed(true);
          setHistLoading(false);
        }
      }
    }
    load();
    const id = setInterval(load, 30000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [connection, market.symbol]);

  useEffect(() => {
    let stop = false;
    async function load() {
      const rows = await Promise.all(
        marketsDoc.markets.map(async (m) => {
          try {
            const v = await readMarkOnly(connection, m.symbol);
            return v == null ? null : ([m.iso3, v] as const);
          } catch {
            return null;
          }
        })
      );
      if (stop) return;
      const next: Record<string, number> = {};
      for (const row of rows) if (row) next[row[0]] = row[1];
      setSwitchMarks(next);
      for (const m of marketsDoc.markets) {
        if (stop) return;
        const addr = deployment.markets.find((d) => d.symbol === m.symbol)?.index;
        if (!addr) continue;
        const hist = await fetchHistory(connection, addr, 12).catch(() => null);
        if (stop || !hist) continue;
        setSparks((prev) => ({ ...prev, [m.iso3]: hist.prices }));
      }
    }
    load();
    const id = setInterval(load, 20000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [connection]);

  const mark = index?.mark ?? null;
  const printScaled = country.latest_inflation_yoy != null ? Math.round(country.latest_inflation_yoy * PRICE_SCALE) : null;
  const size = Math.max(1, Math.round(contracts)) * CONTRACT;
  const mm = index && now != null
    ? maintenanceBps(Math.floor(now / 1000), index.releaseTs, index.ramp, index.baseMm, index.maxMm)
    : marketsDoc.base_mm_bps;
  // Opening needs equity >= maintenance, so leverage is capped by 1 / (maintenance x 1.25 buffer).
  const mmBuffered = Math.ceil(mm * 1.25);
  const levCap = Math.max(1, Math.min(marketsDoc.max_leverage, Math.floor(10000 / mmBuffered)));
  const lev = Math.min(levCap, Math.max(1, leverage));
  const imBps = Math.max(Math.floor(10000 / lev), mmBuffered);
  const collateral = Math.ceil((size * imBps) / 10000);
  const signed = side === "long" ? size : -size;
  const entry = mark ?? printScaled ?? market.latest_scaled;
  const liq = liquidationPrice(signed, entry, collateral, 0, mm);
  const fundingDay = index && mark != null ? Math.trunc((signed * (index.perp - mark)) / PRICE_SCALE) : 0;
  const openPnl = position && mark != null ? pnl(position.size, position.entry, mark) : 0;
  const oracleMatch = !!(chain.publicKey && index && chain.publicKey.toBase58() === index.oracle);
  const windowDone = !!(index && now != null && Math.floor(now / 1000) >= index.proposeTs + index.challenge);

  const steps = useMemo(() => {
    const s = index?.status ?? 0;
    return [
      { t: "Trading against the ladder", on: s === 0, done: s > 0 },
      { t: "Oracle posts the print + bond", on: s === 1, done: s > 1 },
      { t: `Challenge window ${index ? Math.round(index.challenge / 60) : 10} min`, on: s === 1 && !windowDone, done: s > 1 || windowDone },
      { t: s === 2 ? "Disputed · frozen" : "Settled at the print", on: s >= 2, done: s === 3 },
    ];
  }, [index, windowDone]);

  const curve = useMemo(() => clampSurvival(rungs.map((r) => r.probability)), [rungs]);
  // Collapsed ladder: the strikes nearest the live mark; toggle shows the full grid.
  const [ladderOpen, setLadderOpen] = useState(false);
  const visibleIds = useMemo(() => {
    const ref = mark ?? market.latest_scaled;
    const near = [...rungs].sort((a, b) => Math.abs(a.strike - ref) - Math.abs(b.strike - ref)).slice(0, LADDER_SHOWN);
    return new Set(near.map((r) => r.id));
  }, [rungs, mark, market.latest_scaled]);

  // Release-day replay: client-side simulation of what settlement does to the ladder and the perp.
  const [simPrint, setSimPrint] = useState<number | null>(null);
  const [simStage, setSimStage] = useState(0);
  const simValue = simPrint ?? (mark != null ? Number((mark / PRICE_SCALE).toFixed(2)) : market.latest_scaled / PRICE_SCALE);
  const simScaled = Math.round(simValue * PRICE_SCALE);
  const simMark = mark ?? market.latest_scaled;
  const simCurveMark = useMemo(
    () => (rungs.length ? expectedPrice(index?.first ?? market.first_scaled, index?.step ?? market.step_scaled, clampSurvival(rungs.map((r) => Math.round(r.probability * 1e9)))) : simMark),
    [rungs, index, market, simMark]
  );
  function runReplay() {
    setSimStage(1);
    setTimeout(() => setSimStage(2), 900);
    setTimeout(() => setSimStage(3), 1800);
    setTimeout(() => setSimStage(4), 2700);
  }

  const change = hist?.change24h;
  const flash = change != null && change >= 0 ? "up" : "down";

  return (
    <main className="desk">
      <nav className="switcher">
        {marketsDoc.markets.map((m) => {
          const c = switchMarks[m.iso3];
          const active = m.iso3 === country.iso3;
          return (
            <a key={m.iso3} href={`/country/${m.iso3}`} className={active ? "sw on" : "sw"}>
              <span>
                <em>{m.iso3}</em>
                <b className="num">{c != null ? `${(c / PRICE_SCALE).toFixed(2)}%` : "…"}</b>
              </span>
              <Spark values={sparks[m.iso3]} />
            </a>
          );
        })}
      </nav>
      <header className="term-head">
        <div>
          <div className="kicker">{market.symbol} · devnet</div>
          <h1>
            {flagEmoji(iso2.get(country.iso3))} {country.name}
          </h1>
          <div className="meta">{country.headline_issue}</div>
        </div>
        <div className="figures">
          <div>
            <span>Live mark</span>
            <b>{mark == null ? "—" : <Num value={mark / PRICE_SCALE} suffix="%" />}</b>
          </div>
          <div>
            <span>24h</span>
            <b className={flash}>
              {change == null ? "…" : `${change >= 0 ? "+" : ""}${change.toFixed(2)} pp`}
            </b>
          </div>
          <div>
            <span>Release</span>
            <b className="num">{now == null ? "—" : countdown(market.release_ts, now)}</b>
          </div>
          <div>
            <span>24h vol</span>
            <b className="num">{hist ? `$${hist.volume24h.toFixed(0)}` : "…"}</b>
          </div>
          <div>
            <span>Open interest</span>
            <b className="num">{index ? ((index.oiLong + index.oiShort) / CONTRACT).toFixed(0) : "…"}</b>
          </div>
          <div>
            <span>Funding</span>
            <b className="num">{index ? `${((index.perp - index.mark) / 100).toFixed(1)} bps` : "…"}</b>
          </div>
          <div>
            <span>Status</span>
            <b>{loading ? "Syncing" : missing ? "Not on chain" : STATUS[index?.status ?? 0]}</b>
          </div>
        </div>
      </header>

      {now != null && now / 1000 >= market.release_ts && index?.status === 0 ? (
        <div className="panel" style={{ margin: "0 0 8px", borderColor: "var(--gold)" }}>
          {OFFICIAL[market.symbol] ? (
            <>
              <b>Official print: {(OFFICIAL[market.symbol].value / PRICE_SCALE).toFixed(2)}%</b>{" "}
              <span className="chart-note">({OFFICIAL[market.symbol].source})</span>
              <div className="chart-note" style={{ marginTop: 6 }}>
                On-chain settlement is pending: the oracle key is offline, so the print has not been proposed to the program yet and the
                market still shows Trading. Indicative settlement at this print: rungs at or above {(OFFICIAL[market.symbol].value / PRICE_SCALE).toFixed(2)}% pay NO, rungs below pay YES;
                a long opened at the last mark ({mark != null ? fmtPct(mark) : "…"}%) would settle at{" "}
                {mark != null ? fmtUsd(pnl(CONTRACT, mark, OFFICIAL[market.symbol].value)) : "…"} per contract.
              </div>
            </>
          ) : (
            <span className="chart-note">Release time reached. Waiting for the oracle to propose the official print; on-chain settlement is pending.</span>
          )}
        </div>
      ) : null}
      <div className="term-grid">
        <section className="panel chart-cell">
            <header className="ph">
              <h2>{view === "chart" ? "Mark" : "Distribution"}</h2>
              <div className="row">
                {(["1m", "5m", "1h"] as const).map((k) => (
                  <button key={k} className={tf === k ? "btn slim" : "btn ghost slim"} onClick={() => setTf(k)}>{k}</button>
                ))}
                <button className="btn ghost slim" onClick={() => setView(view === "chart" ? "dist" : "chart")}>{view === "chart" ? "PDF" : "Candles"}</button>
              </div>
            </header>
            {view === "dist" ? (
              <DistributionChart rungs={rungs} mark={mark} printPct={country.latest_inflation_yoy} step={index?.step || market.step_scaled} />
            ) : histLoading ? (
              <div className="skel chart-box" />
            ) : (
              <CandleChart candles={hist?.candles[tf] || []} official={country.latest_inflation_yoy} failed={histFailed} />
            )}
          </section>
          <section className="panel book-cell">
            <header className="ph">
              <h2>Ladder</h2>
              <span className="num" style={{ color: "var(--muted)", fontSize: 12 }}>{ticket} USDC / click</span>
            </header>
            {loading ? (
              <div className="skel" style={{ height: 180 }} />
            ) : (
              <table className="ladder">
                <thead>
                  <tr>
                    <th>Strike</th>
                    <th>P(above)</th>
                    <th></th>
                    <th title="Survival curve the mark uses: prices forced non-increasing">Curve</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rungs.map((r, i) => (ladderOpen || visibleIds.has(r.id)) ? (
                    <tr key={r.id}>
                      <td className="num">above {fmtPct(r.strike)}%</td>
                      <td><div className="pbar"><span style={{ width: `${Math.round(r.probability * 100)}%` }} /></div></td>
                      <td className="num">{(r.probability * 100).toFixed(1)}¢</td>
                      <td className="num" style={{ color: curve[i] != null && Math.abs(curve[i] - r.probability) > 0.0005 ? "var(--rose, #e5484d)" : "var(--muted)" }} title={curve[i] != null && Math.abs(curve[i] - r.probability) > 0.0005 ? "Crossed with a lower strike: the mark uses the clamped value" : "Consistent"}>
                        {curve[i] != null ? `${(curve[i] * 100).toFixed(1)}` : "—"}
                      </td>
                      <td>
                        <button className="btn mint slim" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, true, Math.round(ticket * 1_000_000))}>YES</button>{" "}
                        <button className="btn rose slim" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, false, Math.round(ticket * 1_000_000))}>NO</button>
                        {r.yesShares || r.noShares ? <span className="hold-tag" title={`You hold ${(r.yesShares / 1e6).toFixed(2)} YES · ${(r.noShares / 1e6).toFixed(2)} NO`}>held</span> : null}
                      </td>
                    </tr>
                  ) : null)}
                </tbody>
              </table>
            )}
            {rungs.length > LADDER_SHOWN ? (
              <button className="btn ghost slim ladder-toggle" type="button" onClick={() => setLadderOpen((v) => !v)}>
                {ladderOpen ? `Show ${LADDER_SHOWN} strikes near the mark ▴` : `Show all ${rungs.length} strikes ▾`}
              </button>
            ) : null}
            <div className="field">
              <label>Ticket size, test USDC</label>
              <input type="number" min={1} value={ticket} onChange={(e) => setTicket(Number(e.target.value) || 1)} />
            </div>
          </section>

        <aside className={sheet ? "ticket ticket-cell open" : "ticket ticket-cell"}>
          <button className="sheet-handle" type="button" onClick={() => setSheet((v) => !v)}>{sheet ? "Hide ticket" : "Trade"}</button>
          <section className="panel">
            <h2>Perp</h2>
            <div className="seg">
              <button className={side === "long" ? "on long" : ""} onClick={() => setSide("long")}>Long</button>
              <button className={side === "short" ? "on short" : ""} onClick={() => setSide("short")}>Short</button>
            </div>
            <div className="field">
              <label>Contracts · $1 per 1.00 percentage point</label>
              <input type="number" min={1} max={10000} value={contracts} onChange={(e) => setContracts(Number(e.target.value) || 1)} />
            </div>
            <div className="field">
              <label>Leverage {lev}× · initial margin {(imBps / 100).toFixed(0)}%{levCap < marketsDoc.max_leverage ? ` · capped at ${levCap}× near the print` : ""}</label>
              <input type="range" min={1} max={levCap} value={lev} onChange={(e) => setLeverage(Number(e.target.value))} />
            </div>
            <div className="quotes">
              <div><span>Entry</span><b className="num">{fmtPct(entry)}%</b></div>
              <div><span>Est. liquidation</span><b className="num">{liq == null ? "—" : `${fmtPct(liq)}%`}</b></div>
              <div><span>Margin</span><b className="num">{fmtUsd(collateral)}</b></div>
              <div><span>Fee</span><b className="num">$0.00</b></div>
              <div><span>Funding / day</span><b className="num">{fmtUsd(fundingDay)}</b></div>
              <div><span>Maintenance now</span><b className="num">{(mm / 100).toFixed(1)}%</b></div>
            </div>
            <p className="chart-note">
              Maintenance climbs from {(marketsDoc.base_mm_bps / 100).toFixed(0)}% to {(marketsDoc.max_mm_bps / 100).toFixed(0)}% over the last three days before the release. A positive funding figure means this side receives.
              {!chain.connected ? " Connect a devnet wallet to trade. The book is readable without one." : ""}
            </p>
            <div className="row">
              <button className={side === "long" ? "btn mint" : "btn rose"} disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.openPosition(market.symbol, market.count, side === "long", size, collateral)}>
                {chain.busy?.startsWith("Open") ? "Sending…" : side === "long" ? "Open long" : "Open short"}
              </button>
              <button className="btn ghost" disabled={!!chain.busy || !position} onClick={() => chain.closePosition(market.symbol, market.count)}>Close</button>
            </div>
          </section>

          <section className="panel" style={{ marginTop: 12 }}>
            <h2>Position</h2>
            {position && mark != null ? (
              <div className="quotes">
                <div><span>Size</span><b className="num">{position.size / CONTRACT} {position.size > 0 ? "long" : "short"}</b></div>
                <div><span>Entry</span><b className="num">{fmtPct(position.entry)}%</b></div>
                <div><span>Collateral</span><b className="num">{fmtUsd(position.collateral)}</b></div>
                <div><span>Unrealized</span><b className={openPnl >= 0 ? "up" : "down"}>{fmtUsd(openPnl)}</b></div>
              </div>
            ) : (
              <p className="chart-note">{chain.connected ? "No open position on this index." : "Connect a wallet to see your position."}</p>
            )}
          </section>

          <section className="panel" style={{ marginTop: 12 }}>
            <h2>Oracle desk</h2>
            {index?.status === 0 && oracleMatch ? (
              <div className="field">
                <label>Official print, percent. Only after release.</label>
                <input value={printInput} onChange={(e) => setPrintInput(e.target.value)} />
                <button className="btn" disabled={!!chain.busy || now == null || Math.floor(now / 1000) < index.releaseTs} onClick={() => chain.propose(market.symbol, Math.round(Number(printInput) * PRICE_SCALE))}>Propose</button>
              </div>
            ) : null}
            {index?.status === 1 ? (
              <div className="field">
                <label>Dispute with a different print</label>
                <input value={printInput} onChange={(e) => setPrintInput(e.target.value)} />
                <div className="row">
                  <button className="btn ghost" disabled={!!chain.busy || windowDone} onClick={() => chain.dispute(market.symbol, Math.round(Number(printInput) * PRICE_SCALE))}>Dispute</button>
                  <button className="btn" disabled={!!chain.busy || !windowDone} onClick={() => chain.finalize(market.symbol, new PublicKey(index.oracle))}>Finalize</button>
                </div>
              </div>
            ) : null}
            {index?.status === 3 ? (
              <div>
                {rungs.map((r) =>
                  (index.settled > r.strike ? r.yesShares : r.noShares) > 0 ? (
                    <button key={r.id} className="btn slim" style={{ margin: 4 }} onClick={() => chain.claim(market.symbol, r.id)}>
                      Claim {fmtPct(r.strike)}
                    </button>
                  ) : null
                )}
              </div>
            ) : null}
            {!oracleMatch && index?.status === 0 ? <p className="chart-note">The propose control appears on the oracle wallet after the release time. Anyone can dispute a live proposal.</p> : null}
          </section>
        </aside>
        <section className="panel tabs-cell">
        <div className="tabs">
          {(["trades", "pos", "hold", "settle"] as const).map((k) => (
            <button key={k} className={tab === k ? "btn slim on" : "btn ghost slim"} onClick={() => setTab(k)}>
              {k === "pos" ? "Positions" : k === "hold" ? "Holdings" : k === "trades" ? "Trades" : "Settlement"}
            </button>
          ))}
        </div>
        {tab === "trades" ? (
          <table className="ladder">
            <thead><tr><th>Time</th><th>Side</th><th>Mark</th><th>Size</th><th></th></tr></thead>
            <tbody>
              {(hist?.trades || []).slice(0, 12).map((t) => (
                <tr key={t.sig}>
                  <td className="num">{new Date(t.time * 1000).toLocaleTimeString()}</td>
                  <td>{t.kind}</td>
                  <td className="num">{t.price.toFixed(2)}%</td>
                  <td className="num">{t.size.toFixed(2)}</td>
                  <td><a href={`https://explorer.solana.com/tx/${t.sig}?cluster=devnet`}>tx</a></td>
                </tr>
              ))}
              {!hist?.trades.length ? <tr><td colSpan={5}>No parsed trades yet.</td></tr> : null}
            </tbody>
          </table>
        ) : null}
        {tab === "pos" ? <p className="chart-note">{position ? `${position.size / CONTRACT} contracts @ ${fmtPct(position.entry)}%` : "No open position."}</p> : null}
        {tab === "hold" ? <p className="chart-note">{rungs.filter((r) => r.yesShares || r.noShares).map((r) => `${fmtPct(r.strike)} YES ${(r.yesShares / 1e6).toFixed(2)} NO ${(r.noShares / 1e6).toFixed(2)}`).join(" · ") || "No ladder holdings."}</p> : null}
        {tab === "settle" ? (
          <>
            <div className="timeline">
              {steps.map((s) => (
                <div key={s.t} className={s.on || s.done ? "tl on" : "tl"}><i /><div>{s.t}</div></div>
              ))}
            </div>
            <p className="chart-note">{market.release_label}</p>
            {index?.status === 1 ? <p>Proposed {fmtPct(index.proposed)}%. {windowDone ? "Window closed." : "Window open."}</p> : null}
            {index?.status === 2 ? <p>Disputed at {fmtPct(index.disputed)}% against {fmtPct(index.proposed)}%. Closes and claims stay frozen.</p> : null}
            {index?.status === 3 ? <p>Settled at {fmtPct(index.settled)}%.</p> : null}
            <div className="replay">
              <h3 style={{ margin: "14px 0 6px" }}>Release-day replay <span className="chart-note">simulation · nothing is sent on chain</span></h3>
              <p className="chart-note">Pick a print and replay the settlement path on today&apos;s live ladder: the oracle posts it with a 25 USDC bond, the 10-minute challenge window passes, every rung pays YES or NO, and open perps snap from the ladder mark to the print.</p>
              <div className="row" style={{ alignItems: "center", gap: 8 }}>
                <label className="num">Official print %</label>
                <input type="number" step={0.01} value={simValue} onChange={(e) => { setSimPrint(Number(e.target.value)); setSimStage(0); }} style={{ width: 90 }} />
                <button className="btn slim" onClick={runReplay}>Replay release</button>
              </div>
              <div className="timeline">
                {["Oracle posts print + 25 USDC bond", "Challenge window (10 min) passes, no dispute", "Ladder resolves", "Perp marks to the print"].map((t, i) => (
                  <div key={t} className={simStage > i ? "tl on" : "tl"}><i /><div>{t}</div></div>
                ))}
              </div>
              {simStage >= 3 ? (
                <table className="ladder">
                  <thead><tr><th>Strike</th><th>Pre-print YES</th><th>Pays</th></tr></thead>
                  <tbody>
                    {rungs.map((r) => (
                      <tr key={r.id}>
                        <td className="num">above {fmtPct(r.strike)}%</td>
                        <td className="num">{(r.probability * 100).toFixed(1)}¢</td>
                        <td className="num">{simScaled > r.strike ? "YES $1.00" : "NO $1.00"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {simStage >= 4 ? (
                <div className="quotes">
                  <div><span>Ladder mark before</span><b className="num">{fmtPct(simCurveMark)}%</b></div>
                  <div><span>Print</span><b className="num">{simValue.toFixed(2)}%</b></div>
                  <div><span>Surprise</span><b className="num">{((simScaled - simCurveMark) / PRICE_SCALE >= 0 ? "+" : "") + ((simScaled - simCurveMark) / PRICE_SCALE).toFixed(2)} pp</b></div>
                  <div><span>10-contract long PnL</span><b className="num">{fmtUsd(pnl(10 * CONTRACT, simCurveMark, simScaled))}</b></div>
                  <div><span>10-contract short PnL</span><b className="num">{fmtUsd(pnl(-10 * CONTRACT, simCurveMark, simScaled))}</b></div>
                  <div><span>Hedge reading</span><b>{simScaled > simCurveMark ? "Long paid out: prices rose faster than the crowd expected" : simScaled < simCurveMark ? "Short paid out: prices cooled faster than expected" : "Print matched the forecast: no transfer"}</b></div>
                </div>
              ) : null}
            </div>
          </>
        ) : null}
        </section>
      </div>
      <footer className="site">
        {country.latest_inflation_source} {country.latest_inflation_period}.{" "}
        {country.latest_inflation_source_url ? <a href={country.latest_inflation_source_url}>{country.latest_inflation_source_url}</a> : null}
        <div>{market.source_note}</div>
        {country.notes ? <div>{country.notes}</div> : null}
        <div className="links">
          <a href="https://github.com/Onegeex/nowcast" target="_blank" rel="noreferrer">GitHub</a>{" · "}
          <a href={`https://explorer.solana.com/address/${deployment.programId}?cluster=devnet`} target="_blank" rel="noreferrer">Program on Solana Explorer (devnet)</a>
          {index ? <>{" · "}<a href={`https://explorer.solana.com/address/${deployment.markets.find((m) => m.symbol === market.symbol)?.index}?cluster=devnet`} target="_blank" rel="noreferrer">{market.symbol} index account</a></> : null}
        </div>
      </footer>
      <Toasts receipt={chain.receipt} error={chain.error} />
    </main>
  );
}
