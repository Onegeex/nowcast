"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import marketsDoc from "@/data/markets.json";
import { useNowcast, type LadderRung } from "@/lib/chain";
import { clampSurvival, distribution, expectedPrice, fmtPct, PROB_SCALE } from "@/lib/math";

type Mkt = (typeof marketsDoc.markets)[number] & {
  settled_symbol?: string;
  settled_print?: number;
  settled_period?: string;
  settled_source?: string;
  settled_source_url?: string;
  settlement_tx?: string;
};

/**
 * Read-only proof of the mechanism on a real release: the frozen November US ladder (read from devnet),
 * the mark it implied before the print, and the official print it settled to on chain.
 */
export function LadderPreview() {
  const chain = useNowcast();
  const all = marketsDoc.markets as Mkt[];
  const next = all.find((x) => x.iso3 === "USA" && x.settled_symbol) ?? null;
  const old = all.find((x) => x.symbol === (next?.settled_symbol ?? "US_CPI_YOY"))!;
  const printScaled = next?.settled_print != null ? Math.round(next.settled_print * 10000) : null;
  const [rungs, setRungs] = useState<LadderRung[]>([]);
  const [first, setFirst] = useState(old.first_scaled);
  const [step, setStep] = useState(old.step_scaled);

  useEffect(() => {
    let stop = false;
    (async () => {
      for (let attempt = 0; attempt < 4 && !stop; attempt++) {
        try {
          const data = await chain.readIndex(old.symbol, old.count);
          if (data && !stop) {
            setRungs(data.rungs);
            setFirst(data.index.first);
            setStep(data.index.step);
            return;
          }
        } catch {}
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const probs = useMemo(() => rungs.map((r) => Math.round(r.probability * PROB_SCALE)), [rungs]);
  const curve = useMemo(() => clampSurvival(probs), [probs]);
  const preMark = useMemo(() => (probs.length ? expectedPrice(first, step, curve) : null), [probs, curve, first, step]);
  const bins = useMemo(() => (probs.length ? distribution(first, step, probs) : []), [probs, first, step]);
  const maxW = Math.max(0.0001, ...bins.map((b) => b.weight));
  const surprise = preMark != null && printScaled != null ? (printScaled - preMark) / 10000 : null;

  return (
    <section className="section">
      <h2 className="display">A real release, settled on chain: US CPI, {next?.settled_period ?? "November"}</h2>
      <p className="lede" style={{ maxWidth: 900 }}>
        Read straight from Solana devnet, no wallet needed. This is the November ladder as it stood when trading stopped. Each YES
        price is P(print &gt; strike); the probability-weighted average of the buckets was the perp&apos;s mark. Then the official
        number landed and the oracle settled every rung and position against it.
      </p>
      <div className="split">
        <div className="panel">
          <table className="ladder">
            <thead><tr><th>Strike</th><th>YES before</th><th>Curve used</th><th>Settled</th></tr></thead>
            <tbody>
              {rungs.length === 0
                ? Array.from({ length: old.count }, (_, i) => (
                    <tr key={`s${i}`}><td className="num">above {fmtPct(old.first_scaled + old.step_scaled * i)}%</td><td colSpan={3}><div className="skel" style={{ height: 14 }} /></td></tr>
                  ))
                : rungs.map((r, i) => {
                    const crossed = Math.abs(curve[i] / PROB_SCALE - r.probability) > 0.0005;
                    const yes = printScaled != null && printScaled > r.strike;
                    return (
                      <tr key={r.id}>
                        <td className="num">above {fmtPct(r.strike)}%</td>
                        <td className="num">{(r.probability * 100).toFixed(1)}¢</td>
                        <td className="num" style={{ color: crossed ? "var(--rose)" : "var(--muted)" }}>
                          {((curve[i] / PROB_SCALE) * 100).toFixed(1)}
                          {crossed ? <span className="hold-tag" style={{ color: "var(--rose)", border: "1px solid var(--rose)", borderRadius: 6, padding: "0 5px" }}>clamped</span> : null}
                        </td>
                        <td className="num" style={{ color: yes ? "var(--mint)" : "var(--rose)" }}>{printScaled == null ? "—" : yes ? "YES $1" : "NO $1"}</td>
                      </tr>
                    );
                  })}
            </tbody>
          </table>
          <p className="chart-note">Red “clamped” = a crossed price the program forces downhill so the curve stays a valid distribution.</p>
        </div>
        <div className="panel">
          <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 200, padding: "8px 0" }}>
            {bins.length === 0 ? <div className="skel" style={{ width: "100%", height: "100%" }} /> : null}
            {bins.map((b) => (
              <div key={b.label} title={`${b.label}: ${(b.weight * 100).toFixed(1)}%`} style={{ flex: 1, height: `${(b.weight / maxW) * 100}%`, background: "linear-gradient(180deg,var(--gold),rgba(255,106,61,.5))", borderRadius: 4, minHeight: 2 }} />
            ))}
          </div>
          <div className="chart-note" style={{ display: "flex", justifyContent: "space-between" }}>
            <span>&lt; {fmtPct(first)}%</span><span>implied distribution before the print</span><span>&gt; {fmtPct(first + step * Math.max(0, old.count - 1))}%</span>
          </div>
          <div className="quotes" style={{ marginTop: 14 }}>
            <div><span>Ladder mark before the print</span><b className="num">{preMark != null ? `${fmtPct(preMark)}%` : "…"}</b></div>
            <div><span>Official print ({next?.settled_period ?? "2026-11"})</span><b className="num">{next?.settled_print != null ? `${next.settled_print.toFixed(2)}%` : "—"}</b></div>
            <div><span>Surprise vs the crowd</span><b className="num">{surprise != null ? `${surprise >= 0 ? "+" : ""}${surprise.toFixed(2)} pp` : "…"}</b></div>
            <div><span>1-contract long at the mark</span><b className="num">{surprise != null ? `${surprise >= 0 ? "+" : "−"}$${Math.abs(surprise).toFixed(2)}` : "…"}</b></div>
          </div>
          <p className="chart-note" style={{ marginTop: 10 }}>
            {next?.settled_source ? <>Source: {next.settled_source}. </> : null}
            {next?.settlement_tx ? <a href={`https://explorer.solana.com/tx/${next.settlement_tx}?cluster=devnet`} target="_blank" rel="noreferrer">Settlement transaction on Solana Explorer</a> : null}
          </p>
          <div className="hero-actions" style={{ marginTop: 12 }}>
            <Link className="btn" href="/country/USA">Trade the December US ladder</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
