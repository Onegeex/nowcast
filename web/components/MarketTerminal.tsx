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
  distribution,
  fmtPct,
  fmtUsd,
  liquidationPrice,
  maintenanceBps,
  pnl,
  yesProbability,
} from "@/lib/math";
import { flagEmoji, type Country } from "@/lib/types";
import { MarkChart } from "./MarkChart";
import { Num } from "./Num";
import { Toasts } from "./Toasts";

type MarketCfg = (typeof marketsDoc.markets)[number];
const iso2 = new Map((centroids as { iso3: string; iso2: string }[]).map((c) => [c.iso3, c.iso2]));
const STATUS = ["Trading", "Print proposed", "Disputed · frozen", "Settled"];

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
    } catch {
      setMissing(true);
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

  const probs = rungs.map((r) => yesProbability(r.yes, r.no));
  const bins = rungs.length ? distribution(rungs[0].strike, index?.step || market.step_scaled, probs) : [];
  const maxW = Math.max(0.001, ...bins.map((b) => b.weight));
  const mark = index?.mark ?? null;
  const printScaled = country.latest_inflation_yoy != null ? Math.round(country.latest_inflation_yoy * PRICE_SCALE) : null;
  const vsPrint = mark != null && printScaled != null ? (mark - printScaled) / PRICE_SCALE : null;
  const size = Math.max(1, Math.round(contracts)) * CONTRACT;
  const lev = Math.min(marketsDoc.max_leverage, Math.max(1, leverage));
  const imBps = Math.floor(10000 / lev);
  const collateral = Math.ceil((size * imBps) / 10000);
    const mm = index && now != null
    ? maintenanceBps(Math.floor(now / 1000), index.releaseTs, index.ramp, index.baseMm, index.maxMm)
    : marketsDoc.base_mm_bps;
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

  return (
    <main className="wrap">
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
            <span>Vs last print</span>
            <b className={vsPrint != null && vsPrint >= 0 ? "up" : "down"}>
              {vsPrint == null ? "—" : `${vsPrint >= 0 ? "+" : ""}${vsPrint.toFixed(2)} pp`}
            </b>
          </div>
          <div>
            <span>Release</span>
            <b className="num">{now == null ? "—" : countdown(market.release_ts, now)}</b>
          </div>
          <div>
            <span>Status</span>
            <b>{loading ? "Syncing" : missing ? "Not on chain" : STATUS[index?.status ?? 0]}</b>
          </div>
        </div>
      </header>

      <div className="term">
        <div>
          <section className="panel">
            <h2>Mark</h2>
            {loading ? <div className="skel chart-box" /> : <MarkChart symbol={market.symbol} markPct={mark == null ? null : mark / PRICE_SCALE} printPct={country.latest_inflation_yoy} />}
          </section>
          <div className="stack split">
            <section className="panel">
              <h2>Implied distribution</h2>
              {loading ? (
                <div className="skel" style={{ height: 140 }} />
              ) : (
                <>
                  <div className="hist" aria-hidden>
                    {bins.map((b) => (
                      <i key={b.label} title={`${b.label} ${(b.weight * 100).toFixed(1)}%`} style={{ height: `${Math.max(6, (b.weight / maxW) * 100)}%` }} />
                    ))}
                  </div>
                  <div className="mark-line" />
                  <p className="chart-note">
                    Gold tick is the expected value{mark != null ? ` at ${fmtPct(mark)}%` : ""}. Bars are the ladder’s probability mass, tails included.
                  </p>
                </>
              )}
            </section>
            <section className="panel">
              <h2>Settlement</h2>
              <div className="timeline">
                {steps.map((s) => (
                  <div key={s.t} className={s.on || s.done ? "tl on" : "tl"}>
                    <i />
                    <div>{s.t}</div>
                  </div>
                ))}
              </div>
              <p className="chart-note">{market.release_label}</p>
              {index?.status === 1 ? <p>Proposed {fmtPct(index.proposed)}%. {windowDone ? "Window closed." : "Window open."}</p> : null}
              {index?.status === 2 ? <p>Disputed at {fmtPct(index.disputed)}% against {fmtPct(index.proposed)}%. Closes and claims stay frozen.</p> : null}
              {index?.status === 3 ? <p>Settled at {fmtPct(index.settled)}%.</p> : null}
            </section>
          </div>
          <section className="panel" style={{ marginTop: 12 }}>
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
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {rungs.map((r) => (
                    <tr key={r.id}>
                      <td className="num">above {fmtPct(r.strike)}%</td>
                      <td><div className="pbar"><span style={{ width: `${Math.round(r.probability * 100)}%` }} /></div></td>
                      <td className="num">{(r.probability * 100).toFixed(1)}¢</td>
                      <td>
                        <button className="btn mint slim" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, true, Math.round(ticket * 1_000_000))}>YES</button>{" "}
                        <button className="btn rose slim" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, false, Math.round(ticket * 1_000_000))}>NO</button>
                        {r.yesShares || r.noShares ? <div className="chart-note">you hold {r.yesShares ? `${(r.yesShares / 1e6).toFixed(2)} YES` : ""} {r.noShares ? `${(r.noShares / 1e6).toFixed(2)} NO` : ""}</div> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="field">
              <label>Ticket size, test USDC</label>
              <input type="number" min={1} value={ticket} onChange={(e) => setTicket(Number(e.target.value) || 1)} />
            </div>
          </section>
        </div>

        <aside className="ticket">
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
              <label>Leverage {lev}× · initial margin {(imBps / 100).toFixed(0)}%</label>
              <input type="range" min={1} max={marketsDoc.max_leverage} value={lev} onChange={(e) => setLeverage(Number(e.target.value))} />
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
      </div>

      <footer className="site">
        {country.latest_inflation_source} {country.latest_inflation_period}.{" "}
        {country.latest_inflation_source_url ? <a href={country.latest_inflation_source_url}>{country.latest_inflation_source_url}</a> : null}
        <div>{market.source_note}</div>
        {country.notes ? <div>{country.notes}</div> : null}
      </footer>
      <Toasts receipt={chain.receipt} error={chain.error} />
    </main>
  );
}
