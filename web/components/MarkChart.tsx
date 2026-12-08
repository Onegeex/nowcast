"use client";

import { useEffect, useRef } from "react";
import { ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";

export function MarkChart({
  markPct,
  printPct,
  symbol,
}: {
  markPct: number | null;
  printPct: number | null;
  symbol: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const liveRef = useRef<ISeriesApi<"Line"> | null>(null);
  const printRef = useRef<ISeriesApi<"Line"> | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#9c9488", fontFamily: "JetBrains Mono, ui-monospace, monospace" },
      grid: { vertLines: { color: "rgba(240,194,122,0.06)" }, horzLines: { color: "rgba(240,194,122,0.06)" } },
      rightPriceScale: { borderColor: "rgba(240,194,122,0.16)" },
      timeScale: { borderColor: "rgba(240,194,122,0.16)", timeVisible: true },
      crosshair: { vertLine: { color: "rgba(255,106,61,0.35)" }, horzLine: { color: "rgba(255,106,61,0.35)" } },
    });
    const live = chart.addLineSeries({ color: "#ff6a3d", lineWidth: 2, priceLineVisible: true });
    const official = chart.addLineSeries({ color: "#f0c27a", lineWidth: 1, lineStyle: 2, priceLineVisible: false });
    chartRef.current = chart;
    liveRef.current = live;
    printRef.current = official;
    return () => {
      chart.remove();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (markPct == null || !liveRef.current || !printRef.current) return;
    const key = `nc-marks-${symbol}`;
    const now = Math.floor(Date.now() / 1000);
    let hist: { t: number; v: number }[] = [];
    try {
      hist = JSON.parse(localStorage.getItem(key) || "[]");
    } catch {
      hist = [];
    }
    const last = hist[hist.length - 1];
    if (!last || now - last.t > 15 || Math.abs(last.v - markPct) > 0.0001) {
      hist = [...hist, { t: now, v: markPct }].slice(-300);
      localStorage.setItem(key, JSON.stringify(hist));
    }
    let points = hist.map((h) => ({ time: h.t as UTCTimestamp, value: h.v }));
    let fallback = false;
    if (points.length < 2) {
      fallback = true;
      const base = printPct ?? markPct;
      points = [
        { time: (now - 3600) as UTCTimestamp, value: base },
        { time: now as UTCTimestamp, value: markPct },
      ];
    }
    const uniq: typeof points = [];
    for (const p of points) {
      if (!uniq.length || p.time > uniq[uniq.length - 1].time) uniq.push(p);
    }
    liveRef.current.setData(uniq);
    if (printPct != null) {
      printRef.current.setData(uniq.map((p) => ({ time: p.time, value: printPct })));
    }
    const span = Math.max(0.4, Math.abs((printPct ?? markPct) - markPct) * 6);
    try {
      const scale = chartRef.current?.priceScale("right") as { setVisibleRange?: (r: { from: number; to: number }) => void } | undefined;
      scale?.setVisibleRange?.({ from: markPct - span, to: markPct + span });
    } catch {
      /* older chart builds ignore a fixed range */
    }
    chartRef.current?.timeScale().fitContent();
    const note = ref.current?.parentElement?.querySelector("[data-chart-note]");
    if (note) {
      note.textContent = fallback
        ? "Fallback curve from the latest official print to the live ladder mark. Not a stored price history."
        : "Session marks from this browser. Gold line is the latest official print in the dataset.";
    }
  }, [markPct, printPct, symbol]);

  return (
    <>
      <div ref={ref} className="chart-box" />
      <p className="chart-note" data-chart-note>
        Loading the mark path…
      </p>
    </>
  );
}
