"use client";

import centroids from "@/data/centroids.json";
import marketsDoc from "@/data/markets.json";
import { flagEmoji, heatHex, type Country } from "@/lib/types";
import Link from "next/link";

const iso2 = new Map((centroids as { iso3: string; iso2: string }[]).map((c) => [c.iso3, c.iso2]));

export function CountryBrief({ country }: { country: Country }) {
  const rows = [
    { label: `CPI YoY ${country.latest_inflation_period || ""}`, value: country.latest_inflation_yoy },
    { label: `Food ${country.food_inflation_period || ""}`, value: country.food_inflation_yoy },
    { label: `Housing ${country.housing_utilities_period || ""}`, value: country.housing_utilities_inflation_yoy ?? null },
    { label: "IMF 2026 annual forecast", value: country.imf_2026_forecast ?? null },
  ].filter((r) => r.value != null) as { label: string; value: number }[];
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.value)));

  return (
    <main className="wrap">
      <header className="term-head">
        <div>
          <div className="kicker">{country.iso3} · dataset only</div>
          <h1>
            {flagEmoji(iso2.get(country.iso3))} {country.name}
          </h1>
          <div className="meta">{country.headline_issue || "No headline issue in the dataset."}</div>
        </div>
        <div className="figures">
          <div>
            <span>Latest CPI</span>
            <b className="num" style={{ color: heatHex(country.latest_inflation_yoy) }}>{country.latest_inflation_yoy == null ? "—" : `${country.latest_inflation_yoy}%`}</b>
          </div>
          <div>
            <span>3-month change</span>
            <b className="num">{country.inflation_3m_change_pp == null ? "—" : `${country.inflation_3m_change_pp > 0 ? "+" : ""}${country.inflation_3m_change_pp} pp`}</b>
          </div>
        </div>
      </header>
      <div className="brief-grid">
        <section className="panel">
          <h2>What the offices published</h2>
          <div className="bars" style={{ marginTop: 12 }}>
            {rows.map((r) => (
              <div key={r.label}>
                <div className="lab">
                  <span>{r.label}</span>
                  <b className="num">{r.value}%</b>
                </div>
                <div className="bar">
                  <i style={{ width: `${Math.max(4, (Math.abs(r.value) / max) * 100)}%`, background: heatHex(r.value) }} />
                </div>
              </div>
            ))}
            {rows.length === 0 ? <p className="chart-note">No CPI print is in the dataset for this economy.</p> : null}
          </div>
          <div className="coming">Market coming. This economy is in the dataset and not listed as a devnet ladder. Nothing here is a tradable price.</div>
          {country.suggested_market ? <p className="chart-note">Dataset suggestion: {country.suggested_market}</p> : null}
        </section>
        <section className="panel">
          <h2>Currency</h2>
          <div className="quotes" style={{ marginTop: 12 }}>
            <div>
              <span>{country.usd_fx_quote || "Local per USD"}</span>
              <b className="num">{country.usd_fx_rate == null ? "—" : country.usd_fx_rate.toLocaleString()}</b>
            </div>
            <div>
              <span>1 year change</span>
              <b className={country.usd_fx_1y_change_pct != null && country.usd_fx_1y_change_pct > 0 ? "down" : "up"}>
                {country.usd_fx_1y_change_pct == null ? "—" : `${country.usd_fx_1y_change_pct > 0 ? "+" : ""}${country.usd_fx_1y_change_pct}%`}
              </b>
            </div>
            <div>
              <span>FX date</span>
              <b className="num">{country.usd_fx_rate_date || "—"}</b>
            </div>
            <div>
              <span>Next CPI date</span>
              <b className="num">{country.next_cpi_release_date || "—"}</b>
            </div>
          </div>
          <p className="chart-note">
            A positive FX change means the local currency weakened versus the dollar. Food and housing bars use the periods printed above, not an invented monthly path.
          </p>
          {country.latest_inflation_source_url ? <p className="chart-note"><a href={country.latest_inflation_source_url}>{country.latest_inflation_source || "Source"}</a></p> : null}
          {country.notes ? <p className="chart-note">{country.notes}</p> : null}
        </section>
      </div>
      <section className="section">
        <h2 className="display">Listed ladders</h2>
        <div className="stats">
          {marketsDoc.markets.map((m) => (
            <Link key={m.iso3} href={`/country/${m.iso3}`} className="stat">
              <span>{m.symbol}</span>
              <strong>{m.iso3}</strong>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
