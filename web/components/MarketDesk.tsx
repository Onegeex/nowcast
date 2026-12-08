"use client";

import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useConnection } from "@solana/wallet-adapter-react";
import marketsDoc from "@/data/markets.json";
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
import type { Country } from "./Explorer";

type MarketCfg = (typeof marketsDoc.markets)[number];

const STATUS = ["Trading", "Print proposed", "Disputed — frozen", "Settled"];

export function MarketDesk({ country }: { country: Country }) {
  const market = marketsDoc.markets.find((m) => m.iso3 === country.iso3) as MarketCfg | undefined;
  return (
    <>
      <header className="page-head">
        <a className="back" href="/">← All countries</a>
        <h1>{country.name}</h1>
        <p className="issue">{country.headline_issue || "No headline issue recorded in the dataset."}</p>
      </header>
      <section className="stats">
        <Stat label="Latest CPI YoY" value={country.latest_inflation_yoy == null ? "—" : `${country.latest_inflation_yoy}%`} note={country.latest_inflation_period || ""} />
        <Stat
          label="Currency vs USD"
          value={country.usd_fx_rate == null ? "—" : country.usd_fx_rate.toLocaleString()}
          note={country.usd_fx_1y_change_pct == null ? "" : `${country.usd_fx_1y_change_pct > 0 ? "+" : ""}${country.usd_fx_1y_change_pct}% in 1y`}
        />
        <Stat label="Food inflation" value={country.food_inflation_yoy == null ? "—" : `${country.food_inflation_yoy}%`} note="" />
        <Stat label="Next release" value={country.next_cpi_release_date || "—"} note={country.next_cpi_reference_period || ""} />
      </section>
      {market ? <LiveMarket country={country} market={market} /> : <Unlisted country={country} />}
      <footer className="sources">
        {country.latest_inflation_source ? <div>Inflation source: {country.latest_inflation_source}</div> : null}
        {country.latest_inflation_source_url ? <div><a href={country.latest_inflation_source_url}>{country.latest_inflation_source_url}</a></div> : null}
        {country.next_cpi_release_publisher ? <div>Release: {country.next_cpi_release_publisher}. {country.next_cpi_release_verification}</div> : null}
        {country.next_cpi_release_source_url ? <div><a href={country.next_cpi_release_source_url}>{country.next_cpi_release_source_url}</a></div> : null}
        {country.notes ? <div>{country.notes}</div> : null}
        {market ? <div>{market.source_note}</div> : null}
      </footer>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <b>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function Unlisted({ country }: { country: Country }) {
  return (
    <section className="panel">
      <h2>Not listed on devnet</h2>
      <p>
        This build trades four ladders: the United States, China, Argentina, and Nigeria. The cost-of-living
        figures above are from the dataset. There is no order book here, and the button does not invent a price.
      </p>
      {country.suggested_market ? <p><b>Dataset suggestion. </b>{country.suggested_market}</p> : null}
    </section>
  );
}

function LiveMarket({ country, market }: { country: Country; market: MarketCfg }) {
  const chain = useNowcast();
  const { connection } = useConnection();
  const [index, setIndex] = useState<OnchainIndex | null>(null);
  const [rungs, setRungs] = useState<LadderRung[]>([]);
  const [position, setPosition] = useState<OnchainPosition | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [side, setSide] = useState<"long" | "short">("long");
  const [contracts, setContracts] = useState(10);
  const [leverage, setLeverage] = useState(market ? marketsDoc.max_leverage : 3);
  const [ticketUsd, setTicketUsd] = useState(10);
  const [printInput, setPrintInput] = useState(country.latest_inflation_yoy?.toFixed(2) || "");
  const [missing, setMissing] = useState(false);

  async function reload() {
    const data = await chain.readIndex(market.symbol, market.count);
    if (!data) {
      setMissing(true);
      setIndex(null);
      return;
    }
    setMissing(false);
    setIndex(data.index);
    setRungs(data.rungs);
    if (chain.publicKey) {
      setPosition(await readPosition(connection, market.symbol, chain.publicKey));
    } else {
      setPosition(null);
    }
  }

  useEffect(() => {
    reload().catch(() => setMissing(true));
    const id = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => reload().catch(() => undefined), 20000);
    return () => {
      clearInterval(id);
      clearInterval(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [market.symbol, chain.publicKey, chain.notice]);

  const probs = rungs.map((r) => yesProbability(r.yes, r.no));
  const bins = rungs.length ? distribution(rungs[0].strike, index?.step || market.step_scaled, probs) : [];
  const maxW = Math.max(0.001, ...bins.map((b) => b.weight));
  const mark = index?.mark ?? null;
  const size = Math.round(contracts * CONTRACT);
  const imBps = Math.floor(10000 / Math.max(1, leverage));
  const collateral = Math.ceil((size * imBps) / 10000);
  const mm = index
    ? maintenanceBps(Math.floor(now / 1000), index.releaseTs, index.ramp, index.baseMm, index.maxMm)
    : marketsDoc.base_mm_bps;
  const signed = side === "long" ? size : -size;
  const entry = mark ?? market.latest_scaled;
  const liq = liquidationPrice(signed, entry, collateral, 0, mm);
  const dayFunding =
    index && mark != null ? Math.trunc((signed * (index.perp - mark)) / PRICE_SCALE) : 0;

  const oracleMatch = chain.publicKey && index && chain.publicKey.toBase58() === index.oracle;
  const windowDone = index ? Math.floor(now / 1000) >= index.proposeTs + index.challenge : false;

  return (
    <div className="market">
      <section className="panel">
        <h2>Ladder · {market.symbol}</h2>
        <div className="mark-row">
          <div>
            <div className="sub">Live mark, from the ladder</div>
            <div className="big">{mark == null ? "—" : <>{fmtPct(mark)}<span>%</span></>}</div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div className="sub">{index ? STATUS[index.status] || "Unknown" : missing ? "Not seeded yet" : "Loading devnet"}</div>
            <b>{countdown(market.release_ts, now)}</b>
            <div className="sub">{market.release_label}</div>
          </div>
        </div>
        <p className="sub">
          Last official print {country.latest_inflation_yoy}% ({country.latest_inflation_period}). The mark is the
          expected value of “CPI YoY is above this strike”, not a copy of that print.
          {index ? ` Perp premium ${fmtPct(index.perp - index.mark, 2)} pp.` : ""}
        </p>
        <div className="bars" aria-hidden>
          {bins.map((b) => (
            <i key={b.label} style={{ height: `${Math.max(4, (b.weight / maxW) * 100)}%` }} title={`${b.label} ${(b.weight * 100).toFixed(1)}%`} />
          ))}
        </div>
        <div className="bar-labels">
          <span>{bins[0]?.label}</span>
          <span>implied distribution</span>
          <span>{bins[bins.length - 1]?.label}</span>
        </div>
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
                <td>above {fmtPct(r.strike, 2)}%</td>
                <td>
                  <div className="pbar"><span style={{ width: `${Math.round(r.probability * 100)}%` }} /></div>
                </td>
                <td>{(r.probability * 100).toFixed(1)}¢</td>
                <td>
                  <button className="btn yes small" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, true, Math.round(ticketUsd * 1_000_000))}>YES</button>{" "}
                  <button className="btn no small" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.buy(market.symbol, market.count, r.id, false, Math.round(ticketUsd * 1_000_000))}>NO</button>
                  {r.yesShares || r.noShares ? <div className="sub">you {r.yesShares ? `${(r.yesShares / 1e6).toFixed(2)} YES` : ""} {r.noShares ? `${(r.noShares / 1e6).toFixed(2)} NO` : ""}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="field">
          <label>Ladder ticket (test USDC)</label>
          <input type="number" min={1} value={ticketUsd} onChange={(e) => setTicketUsd(Number(e.target.value))} />
        </div>
        {index?.status === 3 ? (
          <div>
            {rungs.map((r) =>
              (index.settled > r.strike ? r.yesShares : r.noShares) > 0 ? (
                <button key={r.id} className="btn small" style={{ marginRight: 6 }} onClick={() => chain.claim(market.symbol, r.id)}>
                  Claim {fmtPct(r.strike)}
                </button>
              ) : null
            )}
          </div>
        ) : null}
      </section>
      <section className="panel ticket">
        <h2>Hedge</h2>
        <div className="seg">
          <button className={side === "long" ? "on" : ""} onClick={() => setSide("long")}>Long CPI</button>
          <button className={side === "short" ? "on" : ""} onClick={() => setSide("short")}>Short CPI</button>
        </div>
        <div className="field">
          <label>Contracts (1 contract pays $1 per 1.00 percentage point)</label>
          <input type="number" min={1} max={10000} value={contracts} onChange={(e) => setContracts(Number(e.target.value))} />
        </div>
        <div className="field">
          <label>Leverage {leverage}× · initial margin {imBps / 100}%</label>
          <input type="range" min={1} max={marketsDoc.max_leverage} value={leverage} onChange={(e) => setLeverage(Number(e.target.value))} />
        </div>
        <div className="quote">
          <div><span>Collateral</span><b>{fmtUsd(collateral)}</b></div>
          <div><span>Liq. price</span><b>{liq == null ? "—" : `${fmtPct(liq)}%`}</b></div>
          <div><span>Maintenance</span><b>{(mm / 100).toFixed(0)}% of 1pp</b></div>
          <div><span>Funding / day</span><b>{fmtUsd(dayFunding)}</b></div>
        </div>
        <p className="sub">
          Maintenance tightens from {(marketsDoc.base_mm_bps / 100).toFixed(0)}% to {(marketsDoc.max_mm_bps / 100).toFixed(0)}% over the last 3 days
          before the release. A positive funding number means this side receives; negative means it pays.
          {position ? ` Open PnL ${fmtUsd(pnl(position.size, position.entry, mark || position.entry))} on ${fmtUsd(position.collateral)} collateral.` : ""}
        </p>
        <div className="row">
          <button className="btn" disabled={!!chain.busy || index?.status !== 0} onClick={() => chain.openPosition(market.symbol, market.count, side === "long", size, collateral)}>
            {chain.busy?.startsWith("Open") ? "Sending…" : side === "long" ? "Open long" : "Open short"}
          </button>
          <button className="btn ghost" disabled={!!chain.busy || !position} onClick={() => chain.closePosition(market.symbol, market.count)}>
            Close
          </button>
        </div>
        <Settlement
          index={index}
          printInput={printInput}
          setPrintInput={setPrintInput}
          oracleMatch={!!oracleMatch}
          windowDone={windowDone}
          busy={chain.busy}
          onPropose={() => chain.propose(market.symbol, Math.round(Number(printInput) * PRICE_SCALE))}
          onDispute={() => chain.dispute(market.symbol, Math.round(Number(printInput) * PRICE_SCALE))}
          onFinalize={() => {
            if (!index) return;
            chain.finalize(market.symbol, oracleKey(index.oracle));
          }}
        />
        {chain.error ? <div className="alert">{chain.error}</div> : null}
        {chain.notice ? <div className="ok">{chain.notice}</div> : null}
      </section>
    </div>
  );
}

function oracleKey(b58: string): PublicKey {
  return new PublicKey(b58);
}

function Settlement(props: {
  index: OnchainIndex | null;
  printInput: string;
  setPrintInput: (v: string) => void;
  oracleMatch: boolean;
  windowDone: boolean;
  busy: string | null;
  onPropose: () => void;
  onDispute: () => void;
  onFinalize: () => void;
}) {
  const { index } = props;
  if (!index) return null;
  return (
    <div style={{ marginTop: 14 }}>
      <h2>Settlement</h2>
      <p className="sub">
        After the release, the oracle posts the official print with a 25 USDC bond. Anyone can dispute with a bond
        for {Math.round(index.challenge / 60)} minutes. A dispute freezes claims and perp closes until the guardian resolves it.
        No dispute, and anyone can finalize.
      </p>
      {index.status === 0 ? (
        props.oracleMatch ? (
          <div className="field">
            <label>Official print, percent</label>
            <input value={props.printInput} onChange={(e) => props.setPrintInput(e.target.value)} />
            <button className="btn" disabled={!!props.busy || Math.floor(Date.now() / 1000) < index.releaseTs} onClick={props.onPropose}>
              Propose print
            </button>
          </div>
        ) : (
          <p className="sub">The propose button appears on the oracle wallet after the release time.</p>
        )
      ) : null}
      {index.status === 1 ? (
        <>
          <p>Proposed print <b>{fmtPct(index.proposed)}%</b>. {props.windowDone ? "Challenge window is closed." : "Challenge window is open."}</p>
          <div className="field">
            <label>Dispute with a different print</label>
            <input value={props.printInput} onChange={(e) => props.setPrintInput(e.target.value)} />
            <button className="btn secondary" disabled={!!props.busy || props.windowDone} onClick={props.onDispute}>Dispute</button>
          </div>
          <button className="btn" disabled={!!props.busy || !props.windowDone} onClick={props.onFinalize}>Finalize</button>
        </>
      ) : null}
      {index.status === 2 ? <p>Disputed ({fmtPct(index.disputed)}% vs {fmtPct(index.proposed)}%). The market is frozen until the guardian posts a final print.</p> : null}
      {index.status === 3 ? <p>Settled at <b>{fmtPct(index.settled)}%</b>. Close the perp to take PnL at the print, and claim winning ladder shares.</p> : null}
    </div>
  );
}
