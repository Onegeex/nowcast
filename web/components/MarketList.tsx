"use client";

import { useEffect, useMemo, useState } from "react";
import marketsDoc from "@/data/markets.json";
import centroids from "@/data/centroids.json";
import { countdown } from "@/lib/math";
import { flagEmoji } from "@/lib/types";

const iso2 = new Map((centroids as { iso3: string; iso2: string }[]).map((c) => [c.iso3, c.iso2]));
type Row = (typeof marketsDoc.markets)[number];

function severity(y: number) {
  const a = Math.abs(y);
  if (a < 5) return "calm";
  if (a < 15) return "elevated";
  return "crisis";
}

export function MarketList({ active }: { active: string }) {
  const [q, setQ] = useState("");
  const [region, setRegion] = useState("all");
  const [band, setBand] = useState("all");
  const [sort, setSort] = useState<"release" | "inflation" | "name">("release");
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<number | null>(null);
  const [marks, setMarks] = useState<Record<string, number>>({});
  const [changes, setChanges] = useState<Record<string, number>>({});

  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    try {
      setMarks(JSON.parse(localStorage.getItem("nowcast-marks") || "{}"));
      setChanges(JSON.parse(localStorage.getItem("nowcast-changes") || "{}"));
    } catch {
      /* ignore */
    }
    return () => clearInterval(id);
  }, [active]);

  const regions = useMemo(() => ["all", ...new Set(marketsDoc.markets.map((m) => m.region))], []);
  const rows = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = marketsDoc.markets.filter((m) => m.trading !== false).filter((m) => {
      if (region !== "all" && m.region !== region) return false;
      if (band !== "all" && severity(m.latest_scaled / 10000) !== band) return false;
      if (!query) return true;
      return m.iso3.toLowerCase().includes(query) || (m.name || "").toLowerCase().includes(query);
    });
    return list.slice().sort((a, b) => {
      if (sort === "name") return (a.name || a.iso3).localeCompare(b.name || b.iso3);
      if (sort === "inflation") return Math.abs(b.latest_scaled) - Math.abs(a.latest_scaled);
      return a.release_ts - b.release_ts;
    });
  }, [q, region, band, sort]);

  function markOf(m: Row) {
    return marks[m.iso3] != null ? marks[m.iso3] / 10000 : m.latest_scaled / 10000;
  }

  return (
    <div className="mkt">
      <div className="mkt-bar">
        <button className="btn slim" type="button" onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "Markets"} · {rows.length}</button>
        <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} placeholder="Search country" aria-label="Search markets" />
        <select value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Region">
          {regions.map((r) => <option key={r} value={r}>{r === "all" ? "All regions" : r}</option>)}
        </select>
        <select value={band} onChange={(e) => setBand(e.target.value)} aria-label="Severity">
          <option value="all">All inflation</option>
          <option value="calm">Under 5%</option>
          <option value="elevated">5–15%</option>
          <option value="crisis">15% and above</option>
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as "release" | "inflation" | "name")} aria-label="Sort">
          <option value="release">Release soonest</option>
          <option value="inflation">Highest inflation</option>
          <option value="name">Name</option>
        </select>
      </div>
      {open ? (
        <div className="mkt-pop">
          {rows.slice(0, 60).map((m) => {
            const ch = changes[m.iso3];
            return (
              <a key={m.symbol} href={`/country/${m.iso3}`} className={m.iso3 === active ? "on" : ""}>
                <span>{flagEmoji(iso2.get(m.iso3))} {m.name || m.iso3}</span>
                <b className="num">{markOf(m).toFixed(2)}%</b>
                <em className={ch == null ? "" : ch >= 0 ? "up" : "down"}>{ch == null ? "—" : `${ch >= 0 ? "+" : ""}${ch.toFixed(2)}`}</em>
                <i>{now == null ? "—" : countdown(m.release_ts, now)}{m.release_estimated ? " · est." : ""}</i>
              </a>
            );
          })}
          {rows.length > 60 ? <p className="chart-note">Showing 60 of {rows.length}. Narrow the search.</p> : null}
        </div>
      ) : null}
    </div>
  );
}
