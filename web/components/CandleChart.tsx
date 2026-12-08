"use client";

import { useEffect, useRef } from "react";
import { ColorType, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { Candle } from "@/lib/history";

export function CandleChart({
  candles,
  official,
  failed,
}: {
  candles: Candle[];
  official: number | null;
  failed: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volRef = useRef<ISeriesApi<"Histogram"> | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: "#b7aea2",
        fontFamily: "var(--font-mono), ui-monospace, monospace",
      },
      grid: { vertLines: { color: "rgba(240,194,122,0.05)" }, horzLines: { color: "rgba(240,194,122,0.05)" } },
      rightPriceScale: { borderColor: "rgba(240,194,122,0.16)" },
      timeScale: { borderColor: "rgba(240,194,122,0.16)", timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: "rgba(255,106,61,0.45)", labelBackgroundColor: "#ff6a3d" }, horzLine: { color: "rgba(255,106,61,0.45)", labelBackgroundColor: "#ff6a3d" } },
    });
    const candlesSeries = chart.addCandlestickSeries({
      upColor: "#3ee0a2",
      downColor: "#ff5d73",
      borderUpColor: "#3ee0a2",
      borderDownColor: "#ff5d73",
      wickUpColor: "#3ee0a2",
      wickDownColor: "#ff5d73",
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }),
    });
    const volume = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", color: "rgba(240,194,122,0.45)" });
    chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.78, bottom: 0 } });
    chartRef.current = chart;
    candleRef.current = candlesSeries;
    volRef.current = volume;
    return () => chart.remove();
  }, []);

  useEffect(() => {
    if (!candleRef.current || !volRef.current) return;
    const rows = candles.filter((c, i, arr) => i === 0 || c.time > arr[i - 1].time);
    candleRef.current.setData(rows.map((c) => ({ time: c.time as UTCTimestamp, open: c.open, high: c.high, low: c.low, close: c.close })));
    volRef.current.setData(rows.map((c) => ({ time: c.time as UTCTimestamp, value: c.volume, color: c.close >= c.open ? "rgba(62,224,162,0.45)" : "rgba(255,93,115,0.45)" })));
    if (rows.length) {
      const floor = Math.min(...rows.map((c) => c.low), official ?? Infinity);
      const ceil = Math.max(...rows.map((c) => c.high), official ?? -Infinity);
      const pad = Math.max(0.06, (ceil - floor) * 0.65);
      candleRef.current.applyOptions({
        autoscaleInfoProvider: () => ({ priceRange: { minValue: floor - pad, maxValue: ceil + pad } }),
      });
    }
    if (official != null && rows.length) {
      candleRef.current.createPriceLine({ price: official, color: "#f0c27a", lineWidth: 1, lineStyle: 2, title: "Official print", axisLabelVisible: true });
    }
    chartRef.current?.timeScale().fitContent();
  }, [candles, official]);

  return (
    <div className="chart-wrap">
      <div ref={ref} className="chart-box" />
      {failed ? <p className="chart-note">Chain history failed to load. No synthetic line is shown.</p> : candles.length === 0 ? <p className="chart-note">Waiting for on-chain marks…</p> : <p className="chart-note">Candles from MarkUpdated events. Gold line is the latest official print.</p>}
    </div>
  );
}
