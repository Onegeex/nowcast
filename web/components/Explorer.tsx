"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import marketsDoc from "@/data/markets.json";
import { countdown, fmtPct, heatColor } from "@/lib/math";

export type Country = {
  iso3: string;
  name: string;
  currency: string | null;
  is_aggregate?: boolean;
  latest_inflation_yoy: number | null;
  latest_inflation_period: string | null;
  usd_fx_rate: number | null;
  usd_fx_1y_change_pct: number | null;
  headline_issue: string | null;
  next_cpi_release_date: string | null;
  next_cpi_reference_period?: string | null;
  next_cpi_release_publisher?: string | null;
  next_cpi_release_verification?: string | null;
  next_cpi_release_source_url?: string | null;
  latest_inflation_source?: string | null;
  latest_inflation_source_url?: string | null;
  suggested_market?: string | null;
  notes?: string | null;
  food_inflation_yoy: number | null;
};

const LIVE = new Map(marketsDoc.markets.map((m) => [m.iso3, m]));

export function Explorer({ countries, generatedAt }: { countries: Country[]; generatedAt: string }) {
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("hot");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    const rows = countries.filter((c) => {
      if (!query) return true;
      return (
        c.name.toLowerCase().includes(query) ||
        c.iso3.toLowerCase().includes(query) ||
        (c.currency || "").toLowerCase().includes(query)
      );
    });
    rows.sort((a, b) => {
      if (sort === "mild") return (a.latest_inflation_yoy ?? 999) - (b.latest_inflation_yoy ?? 999);
      if (sort === "fx") return (b.usd_fx_1y_change_pct ?? -999) - (a.usd_fx_1y_change_pct ?? -999);
      if (sort === "release") {
        return (a.next_cpi_release_date || "9999").localeCompare(b.next_cpi_release_date || "9999");
      }
      return (b.latest_inflation_yoy ?? -999) - (a.latest_inflation_yoy ?? -999);
    });
    return rows;
  }, [countries, q, sort]);

  return (
    <>
      <section className="hero">
        <div>
          <div className="kicker">Cost-of-living perps</div>
          <h1>Prices change every week. CPI arrives once a month.</h1>
          <p>
            Pick a country, see what official statistics actually say about inflation, food, and the currency,
            then hedge the next CPI print. The live price is not a guess pasted into an oracle. It is the
            expected value of a ladder of yes/no markets.
          </p>
        </div>
        <div>
          <div className="kicker">Open now</div>
          <p className="sub">
            Four ladders are live on devnet, seeded from the latest official prints. Test funds only.
          </p>
        </div>
      </section>
      <div className="live-row">
        {marketsDoc.markets.map((m) => {
          const c = countries.find((x) => x.iso3 === m.iso3);
          return (
            <Link key={m.symbol} href={`/country/${m.iso3}`} className="live-card">
              <em>{c?.name || m.iso3}</em>
              <strong>
                {c?.latest_inflation_yoy != null ? `${c.latest_inflation_yoy}%` : "—"}
              </strong>
              <small>
                Next print {countdown(m.release_ts, now)}
                <br />
                Ladder {fmtPct(m.first_scaled, 1)}–{fmtPct(m.first_scaled + (m.count - 1) * m.step_scaled, 1)}%
              </small>
            </Link>
          );
        })}
      </div>
      <div className="toolbar">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search country, ISO, or currency"
          aria-label="Search countries"
        />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort countries">
          <option value="hot">Hottest inflation</option>
          <option value="mild">Lowest inflation</option>
          <option value="fx">Currency weakest vs USD</option>
          <option value="release">Next CPI release</option>
        </select>
        <div className="count">{filtered.length} economies · data {generatedAt.slice(0, 16).replace("T", " ")} WAT</div>
      </div>
      <div className="grid">
        {filtered.map((c) => {
          const heat = heatColor(c.latest_inflation_yoy);
          const live = LIVE.has(c.iso3);
          return (
            <Link
              key={c.iso3}
              href={`/country/${c.iso3}`}
              className={live ? "tile live" : "tile"}
              style={{ background: heat.bg, color: heat.fg }}
            >
              <div className="iso">{c.iso3}{live ? " · HEDGE" : ""}</div>
              <div className="name">{c.name}</div>
              <div className="yoy">{c.latest_inflation_yoy == null ? "—" : `${c.latest_inflation_yoy}%`}</div>
              <div className="meta">
                {c.latest_inflation_period || "no CPI print"}
                {c.usd_fx_1y_change_pct != null ? ` · FX ${c.usd_fx_1y_change_pct > 0 ? "+" : ""}${c.usd_fx_1y_change_pct}%` : ""}
              </div>
            </Link>
          );
        })}
      </div>
    </>
  );
}
