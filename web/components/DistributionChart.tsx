"use client";

import { useState } from "react";
import type { LadderRung } from "@/lib/chain";
import { distribution, fmtPct, yesProbability } from "@/lib/math";

export function DistributionChart({
  rungs,
  mark,
  printPct,
  step,
}: {
  rungs: LadderRung[];
  mark: number | null;
  printPct: number | null;
  step: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rungs.length) return <div className="skel" style={{ height: 220 }} />;
  const probs = rungs.map((r) => yesProbability(r.yes, r.no));
  const bins = distribution(rungs[0].strike, step, probs);
  const w = 640;
  const h = 220;
  const pad = 28;
  const maxW = Math.max(0.001, ...bins.map((b) => b.weight));
  const xs = bins.map((b) => b.mid);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const xOf = (v: number) => pad + ((v - minX) / (maxX - minX || 1)) * (w - pad * 2);
  const yOf = (weight: number) => h - pad - (weight / maxW) * (h - pad * 2);
  const pts = bins.map((b) => [xOf(b.mid), yOf(b.weight)] as const);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${line} L${pts[pts.length - 1][0]},${h - pad} L${pts[0][0]},${h - pad} Z`;
  let cum = 0;
  const cdf = bins.map((b) => {
    cum += b.weight;
    return [xOf(b.mid), yOf(cum * maxW * 0.85)] as const;
  });
  const cdfPath = cdf.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const markX = mark != null ? xOf(mark) : null;
  const printX = printPct != null ? xOf(printPct * 10000) : null;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="dist-chart" onMouseLeave={() => setHover(null)}>
      <path d={area} className="pdf" />
      <path d={line} className="pdf-line" />
      <path d={cdfPath} className="cdf" />
      {bins.map((b, i) => (
        <g key={b.label} onMouseEnter={() => setHover(i)}>
          <rect x={pts[i][0] - 14} y={pad} width={28} height={h - pad * 2} fill="transparent" />
          <line x1={pts[i][0]} x2={pts[i][0]} y1={h - pad} y2={h - pad + 4} stroke="rgba(240,194,122,0.35)" />
        </g>
      ))}
      {printX != null ? <line x1={printX} x2={printX} y1={pad} y2={h - pad} className="print-mark" /> : null}
      {markX != null ? <line x1={markX} x2={markX} y1={pad} y2={h - pad} className="ev-mark" /> : null}
      {hover != null ? (
        <g>
          <rect x={Math.min(w - 180, pts[hover][0] + 8)} y={16} width="168" height="48" rx="8" fill="#141922" stroke="rgba(240,194,122,0.35)" />
          <text x={Math.min(w - 170, pts[hover][0] + 16)} y={36} fill="#f6f1e8" fontSize="12">
            {bins[hover].label}
          </text>
          <text x={Math.min(w - 170, pts[hover][0] + 16)} y={54} fill="#f0c27a" fontSize="12">
            P(above) {rungs[Math.min(hover, rungs.length - 1)] ? `${(rungs[Math.min(hover, rungs.length - 1)].probability * 100).toFixed(1)}%` : "—"} · mass {(bins[hover].weight * 100).toFixed(1)}%
          </text>
        </g>
      ) : null}
      <text x={pad} y={16} fill="#9c9488" fontSize="11">
        PDF area · CDF line · EV {mark != null ? `${fmtPct(mark)}%` : ""}
      </text>
    </svg>
  );
}
