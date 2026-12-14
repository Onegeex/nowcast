"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { feature } from "topojson-client";
import centroids from "@/data/centroids.json";
import isoNumeric from "@/data/iso-numeric.json";
import world from "@/data/countries-110m.json";
import marketsDoc from "@/data/markets.json";
import { heatHex, type Country } from "@/lib/types";
import { WorldMap } from "./WorldMap";

const Globe = dynamic(() => import("react-globe.gl"), { ssr: false, loading: () => <div className="map-skel" /> }) as any;

const cents = new Map((centroids as { iso3: string; lat: number; lon: number }[]).map((c) => [c.iso3, c]));
const numeric = isoNumeric as Record<string, string>;
const LIVE_ORDER = ["USA", "CHN", "ARG", "NGA", "VEN", "TUR", "BRA", "IND"];
const LIVE = new Set(marketsDoc.markets.map((m) => m.iso3));

export function InflationGlobe({ countries }: { countries: Country[] }) {
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [focus, setFocus] = useState(0);
  const ref = useRef<{ controls: () => { autoRotate: boolean; autoRotateSpeed: number }; pointOfView: (c: object, ms?: number) => void } | null>(null);

  useEffect(() => {
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      setWebgl(!!gl);
      if (!gl) setFailed(true);
    } catch {
      setWebgl(false);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      const controls = ref.current?.controls?.();
      if (!controls) return;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.55;
    }, 400);
    return () => clearInterval(id);
  }, [webgl]);

  const byIso = useMemo(() => new Map(countries.map((c) => [c.iso3, c])), [countries]);

  const polygons = useMemo(() => {
    const topo = world as unknown as { objects: { countries: unknown } };
    const fc = feature(topo as never, topo.objects.countries as never) as { features: { id?: string | number; geometry: object }[] };
    return fc.features.map((f) => {
      const id = String(f.id ?? "");
      const iso3 = numeric[String(Number(id))] || numeric[id] || "";
      const c = byIso.get(iso3);
      const yoy = c?.latest_inflation_yoy ?? null;
      const alt = yoy == null ? 0.004 : Math.min(0.22, Math.log1p(Math.max(0, yoy)) / 18);
      return {
        geometry: f.geometry,
        iso3,
        name: c?.name || iso3,
        yoy,
        food: c?.food_inflation_yoy ?? null,
        fx: c?.usd_fx_1y_change_pct ?? null,
        color: yoy == null ? "#2a241c" : heatHex(yoy),
        alt,
      };
    });
  }, [byIso]);

  const points = useMemo(
    () =>
      countries
        .map((c) => {
          const g = cents.get(c.iso3);
          if (!g || !LIVE.has(c.iso3) || c.latest_inflation_yoy == null) return null;
          return {
            lat: g.lat,
            lng: g.lon,
            alt: 0.02,
            color: "#fff6ea",
            name: c.name,
            iso3: c.iso3,
            yoy: c.latest_inflation_yoy,
            food: c.food_inflation_yoy,
            fx: c.usd_fx_1y_change_pct,
            radius: 0.42,
          };
        })
        .filter(Boolean),
    [countries]
  );
  const rings = points.filter(Boolean);
  const arcs = useMemo(() => {
    const nodes = LIVE_ORDER.map((iso) => cents.get(iso)).filter(Boolean) as { lat: number; lon: number }[];
    return nodes.map((a, i) => {
      const b = nodes[(i + 1) % nodes.length];
      return { startLat: a.lat, startLng: a.lon, endLat: b.lat, endLng: b.lon };
    });
  }, []);
  const focused = byIso.get(LIVE_ORDER[focus]);

  useEffect(() => {
    const id = setInterval(() => setFocus((n) => (n + 1) % LIVE_ORDER.length), 3200);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const g = cents.get(LIVE_ORDER[focus]);
    const globe = ref.current;
    if (!g || !globe?.pointOfView) return;
    globe.pointOfView({ lat: g.lat, lng: g.lon, altitude: 1.85 }, 1100);
  }, [focus, webgl]);

  if (failed || webgl === false) return <WorldMap countries={countries} />;
  if (webgl === null) return <div className="map-skel" />;

  return (
    <div className="globe-wrap">
      <Globe
        ref={ref as never}
        width={640}
        height={460}
        backgroundColor="rgba(0,0,0,0)"
        atmosphereColor="#ff6a3d"
        atmosphereAltitude={0.18}
        showGraticules
        polygonsData={polygons}
        polygonCapColor={(d: object) => (d as { color: string }).color}
        polygonSideColor={() => "rgba(255,106,61,0.22)"}
        polygonStrokeColor={() => "rgba(246,241,232,0.18)"}
        polygonAltitude={(d: object) => (d as { alt: number }).alt}
        polygonLabel={(d: object) => {
          const p = d as { name: string; yoy: number | null; food: number | null; fx: number | null };
          return `<div style="font-family:'Space Grotesk',sans-serif;background:#141922;color:#f6f1e8;padding:8px 10px;border-radius:10px;border:1px solid rgba(240,194,122,.35)"><b>${p.name}</b><br/>CPI ${p.yoy ?? "—"}% · food ${p.food ?? "—"}% · FX ${p.fx ?? "—"}%</div>`;
        }}
        onPolygonClick={(d: object) => {
          const iso = (d as { iso3: string }).iso3;
          if (iso) location.href = `/country/${iso}`;
        }}
        arcsData={arcs}
        arcStartLat="startLat"
        arcStartLng="startLng"
        arcEndLat="endLat"
        arcEndLng="endLng"
        arcColor={() => ["#ff6a3d", "#f0c27a"]}
        arcAltitude={0.28}
        arcStroke={0.6}
        pointsData={points as object[]}
        pointLat="lat"
        pointLng="lng"
        pointColor="color"
        pointAltitude="alt"
        pointRadius="radius"
        pointLabel={(d: object) => {
          const p = d as { name: string; yoy: number; food: number | null; fx: number | null; iso3: string };
          return `<div style="font-family:Inter,sans-serif;background:#141922;color:#f6f1e8;padding:8px 10px;border-radius:10px;border:1px solid rgba(240,194,122,.35)"><b>${p.name}</b><br/>CPI ${p.yoy}% · food ${p.food ?? "—"}% · FX ${p.fx ?? "—"}%</div>`;
        }}
        onPointClick={(d: object) => {
          const p = d as { iso3: string };
          location.href = `/country/${p.iso3}`;
        }}
        ringsData={rings as object[]}
        ringLat="lat"
        ringLng="lng"
        ringColor={() => "#ff6a3d"}
        ringMaxRadius={5}
        ringPropagationSpeed={1.2}
        ringRepeatPeriod={1400}
      />
      {focused ? (
        <div className="globe-tip">
          <b>{focused.name}</b>
          <span>CPI {focused.latest_inflation_yoy ?? "—"}%</span>
          <a href={`/country/${focused.iso3}`}>Open desk</a>
        </div>
      ) : null}
    </div>
  );
}
