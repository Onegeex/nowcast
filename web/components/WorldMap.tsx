"use client";

import { geoNaturalEarth1, geoPath } from "d3-geo";
import { useMemo, useState } from "react";
import { feature } from "topojson-client";
import centroids from "@/data/centroids.json";
import isoNumeric from "@/data/iso-numeric.json";
import world from "@/data/countries-110m.json";
import { flagEmoji, heatHex, type Country } from "@/lib/types";

type Centroid = { iso3: string; iso2: string; lat: number; lon: number };
const cents = centroids as Centroid[];
const byIso3 = new Map(cents.map((c) => [c.iso3, c]));
const numeric = isoNumeric as Record<string, string>;

export function WorldMap({ countries }: { countries: Country[] }) {
  const byIso = useMemo(() => new Map(countries.map((c) => [c.iso3, c])), [countries]);
  const [tip, setTip] = useState<{ x: number; y: number; c: Country } | null>(null);
  const [q, setQ] = useState("");

  const drawn = useMemo(() => {
    const topo = world as unknown as { objects: { countries: unknown } };
    const fc = feature(topo as never, topo.objects.countries as never) as {
      features: { id?: string | number }[];
    };
    const projection = geoNaturalEarth1().fitExtent(
      [
        [4, 8],
        [760, 400],
      ],
      fc as never
    );
    const path = geoPath(projection);
    const seen = new Set<string>();
    const shapes = fc.features.map((f) => {
      const id = String(f.id ?? "");
      const iso3 = numeric[String(Number(id))] || numeric[id];
      if (iso3) seen.add(iso3);
      const d = path(f as never) || "";
      return { id, iso3, d };
    });
    const dots = countries
      .filter((c) => !seen.has(c.iso3) && byIso3.has(c.iso3))
      .map((c) => {
        const g = byIso3.get(c.iso3)!;
        const xy = projection([g.lon, g.lat]);
        return xy ? { iso3: c.iso3, x: xy[0], y: xy[1] } : null;
      })
      .filter(Boolean) as { iso3: string; x: number; y: number }[];
    return { shapes, dots };
  }, [countries]);

  const hits = q.trim()
    ? countries
        .filter((c) => {
          const s = q.toLowerCase();
          return c.name.toLowerCase().includes(s) || c.iso3.toLowerCase().includes(s);
        })
        .slice(0, 6)
    : [];

  function show(iso3: string | undefined, ev: React.MouseEvent) {
    if (!iso3) return;
    const c = byIso.get(iso3);
    if (!c) return;
    setTip({ x: ev.clientX + 12, y: ev.clientY + 12, c });
  }

  return (
    <div className="map-card">
      <header>
        <h2>Cost of living, every economy</h2>
        <span className="num" style={{ color: "var(--muted)", fontSize: 12 }}>
          {countries.length} countries
        </span>
      </header>
      <div className="search">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search a country or ISO code"
          aria-label="Search countries"
        />
      </div>
      {hits.length > 0 ? (
        <div className="search-results">
          {hits.map((c) => (
            <a key={c.iso3} href={`/country/${c.iso3}`}>
              <span>
                {flagEmoji(byIso3.get(c.iso3)?.iso2)} {c.name}
              </span>
              <b className="num">{c.latest_inflation_yoy == null ? "—" : `${c.latest_inflation_yoy}%`}</b>
            </a>
          ))}
        </div>
      ) : null}
      <svg className="world-map" viewBox="0 0 760 410" role="img" aria-label="World inflation map">
        {drawn.shapes.map((s) => {
          const c = s.iso3 ? byIso.get(s.iso3) : undefined;
          const yoy = c?.latest_inflation_yoy ?? null;
          return (
            <path
              key={s.id + (s.iso3 || "")}
              d={s.d}
              fill={heatHex(yoy)}
              opacity={c ? 0.95 : 0.35}
              onMouseMove={(e) => show(s.iso3, e)}
              onMouseLeave={() => setTip(null)}
              onClick={() => {
                if (s.iso3 && byIso.has(s.iso3)) location.href = `/country/${s.iso3}`;
              }}
            >
              <title>{c ? `${c.name} ${c.latest_inflation_yoy ?? "n/a"}%` : s.iso3 || ""}</title>
            </path>
          );
        })}
        {drawn.dots.map((d) => (
          <circle
            key={d.iso3}
            cx={d.x}
            cy={d.y}
            r={3.2}
            fill={heatHex(byIso.get(d.iso3)?.latest_inflation_yoy ?? null)}
            onMouseMove={(e) => show(d.iso3, e)}
            onMouseLeave={() => setTip(null)}
            onClick={() => (location.href = `/country/${d.iso3}`)}
          />
        ))}
      </svg>
      <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 11, padding: "4px 6px 2px" }}>
        <span>Cooler is lower inflation</span>
        <span style={{ color: "var(--ember)" }}>Hotter is a harder cost of living</span>
      </div>
      {tip ? (
        <div className="tip" style={{ left: tip.x, top: tip.y }}>
          <b>
            {flagEmoji(byIso3.get(tip.c.iso3)?.iso2)} {tip.c.name}
          </b>
          <span className="num">CPI YoY {tip.c.latest_inflation_yoy == null ? "—" : `${tip.c.latest_inflation_yoy}%`} · {tip.c.latest_inflation_period || "no print"}</span>
          <span>Food {tip.c.food_inflation_yoy == null ? "—" : `${tip.c.food_inflation_yoy}%`}</span>
          <span>FX vs USD {tip.c.usd_fx_1y_change_pct == null ? "—" : `${tip.c.usd_fx_1y_change_pct > 0 ? "+" : ""}${tip.c.usd_fx_1y_change_pct}% / 1y`}</span>
        </div>
      ) : null}
    </div>
  );
}
