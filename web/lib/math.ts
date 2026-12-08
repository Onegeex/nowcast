/** Keep in sync with programs/nowcast/src/math.rs. Display math only; the chain is authoritative. */

export const PRICE_SCALE = 10_000;
export const PROB_SCALE = 1_000_000_000;
export const CONTRACT = 1_000_000;

export function yesProbability(yes: number, no: number): number {
  const d = yes + no;
  if (d <= 0) return PROB_SCALE / 2;
  return Math.floor((no * PROB_SCALE) / d);
}

export function clampSurvival(probs: number[]): number[] {
  const out = probs.slice();
  for (let i = 1; i < out.length; i++) {
    if (out[i] > out[i - 1]) out[i] = out[i - 1];
  }
  return out;
}

export function expectedPrice(first: number, step: number, probs: number[]): number {
  const scale = PROB_SCALE;
  const n = probs.length;
  if (n === 0 || step <= 0) return first;
  const half = Math.floor(step / 2);
  let ev = (scale - probs[0]) * (first - half);
  for (let i = 0; i < n - 1; i++) {
    const w = probs[i] - probs[i + 1];
    const ki = first + step * i;
    ev += w * (ki + half);
  }
  const kn = first + step * (n - 1);
  ev += probs[n - 1] * (kn + half);
  return Math.floor(ev / scale);
}

export function maintenanceBps(
  now: number,
  release: number,
  ramp: number,
  base: number,
  maxb: number
): number {
  if (ramp <= 0 || now >= release) return maxb;
  const left = release - now;
  if (left >= ramp) return base;
  return Math.floor(base + ((maxb - base) * (ramp - left)) / ramp);
}

export function liquidationPrice(
  size: number,
  entry: number,
  collateral: number,
  funding: number,
  mmBps: number
): number | null {
  if (size === 0) return null;
  const mm = Math.floor((Math.abs(size) * mmBps) / 10_000);
  const rhs = mm - collateral - funding;
  const delta = Math.trunc((rhs * PRICE_SCALE) / size);
  return entry + delta;
}

export function pnl(size: number, entry: number, price: number): number {
  return Math.trunc((size * (price - entry)) / PRICE_SCALE);
}

export type Bin = { label: string; weight: number; mid: number };

export function distribution(first: number, step: number, probs: number[]): Bin[] {
  const p = clampSurvival(probs);
  const half = Math.floor(step / 2);
  const bins: Bin[] = [];
  bins.push({
    label: `< ${fmtPct(first)}`,
    mid: first - half,
    weight: (PROB_SCALE - p[0]) / PROB_SCALE,
  });
  for (let i = 0; i < p.length - 1; i++) {
    const a = first + step * i;
    bins.push({
      label: `${fmtPct(a)}–${fmtPct(a + step)}`,
      mid: a + half,
      weight: (p[i] - p[i + 1]) / PROB_SCALE,
    });
  }
  const last = first + step * (p.length - 1);
  bins.push({
    label: `> ${fmtPct(last)}`,
    mid: last + half,
    weight: p[p.length - 1] / PROB_SCALE,
  });
  return bins;
}

export function fmtPct(scaled: number, digits = 2): string {
  return (scaled / PRICE_SCALE).toFixed(digits);
}

export function fmtUsd(base: number, digits = 2): string {
  const sign = base < 0 ? "-" : "";
  return `${sign}$${Math.abs(base / 1_000_000).toFixed(digits)}`;
}

export function heatColor(yoy: number | null): { bg: string; fg: string } {
  if (yoy == null || Number.isNaN(yoy)) return { bg: "#e6dfd2", fg: "#5c5348" };
  const t = Math.max(0, Math.min(1, (yoy + 2) / 40));
  const bg =
    t < 0.33
      ? mix("#d7efe4", "#f6e3a4", t / 0.33)
      : t < 0.66
        ? mix("#f6e3a4", "#ee8d5a", (t - 0.33) / 0.33)
        : mix("#ee8d5a", "#7c1f2e", (t - 0.66) / 0.34);
  return { bg, fg: t > 0.72 ? "#fff8f2" : "#1c1612" };
}

function mix(a: string, b: string, t: number): string {
  const pa = hex(a);
  const pb = hex(b);
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function hex(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function countdown(releaseTs: number, nowMs: number): string {
  const left = releaseTs * 1000 - nowMs;
  if (left <= 0) return "Release time reached";
  const s = Math.floor(left / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
}
