"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import marketsDoc from "@/data/markets.json";
import { useNowcast, type LadderRung } from "@/lib/chain";
import { clampSurvival, distribution, fmtPct, PROB_SCALE } from "@/lib/math";

/** Read-only view of the live US ladder: strikes, YES prices, implied distribution, and the mark they produce. No wallet needed. */
export function LadderPreview() {
  const chain = useNowcast();
  const m = marketsDoc.markets.find((x) => x.symbol === "US_CPI_YOY")!;
  const [rungs, setRungs] = useState<LadderRung[]>([]);
  const [mark, setMark] = useState<number | null>(null);
  const [first, setFirst] = useState(m.first_scaled);
  const [step, setStep] = useState(m.step_scaled);

  useEffect(() => {
    let stop = false;
    async function pull() {
      try {
        const data = await chain.readIndex(m.symbol, m.count);
        if (!data || stop) return;
        setRungs(data.rungs);
        setMark(data.index.mark);
        setFirst(data.index.first);
        setStep(data.index.step);
      } catch {}
    }
    pull();
    const id = setInterval(pull, 20000);
    return () => { stop = true; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const probs = useMemo(() => rungs.map((r) => Math.round(r.probability * PROB_SCALE)), [rungs]);
  const curve = useMemo(() => clampSurvival(probs), [probs]);
  const bins = useMemo(() => (probs.length ? distribution(first, step, probs) : []), [probs, first, step]);
  const maxW = Math.max(0.0001, ...bins.map((b) => b.weight));

  return (
    <section className="section">
      <h2 className="display">Live: how the US mark is priced right now</h2>
      <p className="lede" style={{ maxWidth: 880 }}>
        Read straight from Solana devnet, no wallet needed. Each strike is a yes/no pool on November US CPI. Its YES price is
        P(print &gt; strike). Differences between neighbouring strikes give the probability of each bucket, and the
        probability-weighted average of the buckets is the perp&apos;s mark.
      </p>
      <div className="split">
        <div className="panel">
          <table className="ladder">
            <thead><tr><th>Strike</th><th>YES (raw)</th><th>Curve used</th></tr></thead>
            <tbody>
              {rungs.length === 0 ? Array.from({ length: m.count }, (_, i) => (
                <tr key={`s${i}`}><td className="num">above {fmtPct(m.first_scaled + m.step_scaled * i)}%</td><td colSpan={2}><div className="skel" style={{ height: 14 }} /></td></tr>
              )) : null}
              {rungs.map((r, i) => (
                <tr key={r.id}>
                  <td className="num">above {fmtPct(r.strike)}%</td>
                  <td className="num">{(r.probability * 100).toFixed(1)}¢</td>
                  <td className="num" style={{ color: Math.abs(curve[i] / PROB_SCALE - r.probability) > 0.0005 ? "var(--rose)" : "var(--muted)" }}>
                    {(curve[i] / PROB_SCALE * 100).toFixed(1)}
                    {Math.abs(curve[i] / PROB_SCALE - r.probability) > 0.0005 ? <span className="hold-tag" style={{ color: "var(--rose)", border: "1px solid var(--rose)", borderRadius: 6, padding: "0 5px" }}>clamped</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="chart-note">Red = a crossed price the program clamps so the curve stays a valid distribution.</p>
        </div>
        <div className="panel">
          <div style={{ display: "flex", alignItems: "flex-end", gap: 4, height: 220, padding: "8px 0" }}>
            {bins.length === 0 ? <div className="skel" style={{ width: "100%", height: "100%" }} /> : null}
            {bins.map((b) => (
              <div key={b.label} title={`${b.label}: ${(b.weight * 100).toFixed(1)}%`} style={{ flex: 1, height: `${(b.weight / maxW) * 100}%`, background: "linear-gradient(180deg,var(--gold),rgba(255,106,61,.5))", borderRadius: 4, minHeight: 2 }} />
            ))}
          </div>
          <div className="chart-note" style={{ display: "flex", justifyContent: "space-between" }}>
            <span>&lt; {fmtPct(first)}%</span><span>implied distribution of the print</span><span>&gt; {fmtPct(first + step * (rungs.length - 1 || 0))}%</span>
          </div>
          <div className="quotes" style={{ marginTop: 14 }}>
            <div><span>Mark (expected value)</span><b className="num">{mark != null ? `${fmtPct(mark)}%` : "…"}</b></div>
            <div><span>Last official print</span><b className="num">{fmtPct(m.latest_scaled)}%</b></div>
          </div>
          <div className="hero-actions" style={{ marginTop: 14 }}>
            <Link className="btn" href="/country/USA">Open the US desk</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
