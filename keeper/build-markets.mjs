/**
 * Rebuild data/markets.json from the on-chain snapshot plus every monthly or
 * quarterly country that is not on chain yet. The four original ladders and
 * every index already created keep their strike grids.
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = Date.parse("2026-12-14T00:00:00Z");

const REGIONS = {
  Africa: "AGO BDI BEN BFA BWA CAF CIV CMR COG COM CPV DJI DZA EGY ETH GAB GHA GIN GNB GNQ KEN LBR LBY LSO MAR MDG MLI MOZ MRT MUS MWI NAM NER NGA RWA SEN SLE SOM STP SYC TCD TGO TUN TZA UGA ZAF ZMB",
  Americas: "ARG ATG BLZ BOL BRA BRB BHS CAN CHL COL CRI DMA DOM ECU GRD GTM GUY HND HTI JAM KNA LCA MEX NIC PAN PER PRY SLV SUR TTO URY USA VCT VEN",
  Asia: "ARE ARM AZE BGD BHR BRN BTN CHN HKG IDN IND IRN IRQ ISR JOR JPN KAZ KGZ KHM KOR KWT LAO LBN LKA MAC MDV MNG MYS NPL OMN PAK PHL SAU SGP THA TJK TLS TUR UZB VNM",
  Europe: "ALB AUT BEL BGR BIH BLR CHE CYP CZE DEU DNK ESP EST FIN FRA GBR GEO GRC HRV HUN IRL ISL ITA LTU LUX LVA MDA MKD MLT MNE NLD NOR POL PRT ROU RUS SRB SVK SVN SWE UKR XKX SMR",
  Oceania: "AUS FJI KIR NZL PLW PNG SLB TON VUT WSM",
};
const regionOf = new Map();
for (const [region, list] of Object.entries(REGIONS)) for (const iso of list.split(" ")) regionOf.set(iso, region);

export const PRIORITY = ["USA","CHN","ARG","NGA","TUR","IRN","VEN","EGY","PAK","IND","BRA","GBR","JPN","DEU","FRA","ZAF","KEN","GHA","MEX","IDN","KOR","ITA","ESP","CAN","AUS","SAU","NLD","POL","UKR","ETH","BGD","PHL","VNM","COL","THA","MYS"];

function stepFor(yoy) {
  const a = Math.abs(yoy);
  if (a < 8) return 1000;
  if (a < 20) return 5000;
  if (a < 40) return 10000;
  if (a < 80) return 20000;
  if (a < 150) return 50000;
  return 200000;
}

function bump(date, months) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 15, 16, 0, 0));
}

function releaseFor(country) {
  if (country.next_cpi_release_date && Date.parse(country.next_cpi_release_date) >= TODAY) {
    const ts = Math.floor(Date.parse(`${country.next_cpi_release_date}T16:00:00Z`) / 1000);
    return { release_ts: ts, release_label: `${country.next_cpi_release_date} 16:00 UTC`, release_estimated: false };
  }
  const period = String(country.latest_inflation_period || "");
  const quarterly = country.latest_inflation_frequency === "quarterly";
  let cursor;
  const q = period.match(/^(\d{4})-Q([1-4])$/);
  if (q) cursor = new Date(Date.UTC(Number(q[1]), (Number(q[2]) - 1) * 3 + 6, 15, 16, 0, 0));
  else {
    const [y, m] = period.split("-").map(Number);
    cursor = new Date(Date.UTC(y, (m || 1) - 1 + 2, 15, 16, 0, 0));
  }
  while (cursor.getTime() < TODAY) cursor = bump(cursor, quarterly ? 3 : 1);
  const day = cursor.toISOString().slice(0, 10);
  return { release_ts: Math.floor(cursor.getTime() / 1000), release_label: `Estimated ${day} 16:00 UTC`, release_estimated: true };
}

const ROLLS = [
  {
    iso3: "USA", symbol: "US_CPI_DEC26", print: 3.7, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-13T13:30:00Z") / 1000),
    release_label: "Wed 13 Jan 2027 13:30 UTC (08:30 America/New_York)",
    release_estimated: false,
    settled_symbol: "US_CPI_YOY",
    source: "BLS CPI-U, 12-month percent change, not seasonally adjusted",
    source_url: "https://www.bls.gov/news.release/archives/cpi_12102026.htm",
  },
  {
    iso3: "CHN", symbol: "CN_CPI_DEC26", print: 0.6, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-09T01:30:00Z") / 1000),
    release_label: "Estimated Sat 9 Jan 2027 01:30 UTC (09:30 Asia/Shanghai)",
    release_estimated: true,
    settled_symbol: "CN_CPI_YOY",
    source: "NBS China CPI, year-on-year",
    source_url: "https://www.stats.gov.cn/english/PressRelease/202612/t20261210_1966056.html",
  },
  {
    iso3: "NLD", symbol: "NLD_CPI_DEC26", print: 3.4, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-08T06:30:00Z") / 1000),
    release_label: "Estimated Fri 8 Jan 2027 06:30 UTC",
    release_estimated: true,
    settled_symbol: "NLD_CPI_YOY",
    source: "CBS Netherlands CPI, annual rate of change",
    source_url: "https://www.cbs.nl/en-gb/news/2026/50/inflation-down-to-3-4-percent-in-november",
  },
  {
    iso3: "BRA", symbol: "BRA_CPI_DEC26", print: 4.82, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-12T12:00:00Z") / 1000),
    release_label: "Estimated Tue 12 Jan 2027 12:00 UTC",
    release_estimated: true,
    settled_symbol: "BRA_CPI_YOY",
    source: "IBGE IPCA, 12-month change",
    source_url: "https://agenciadenoticias.ibge.gov.br/en/agencia-press-room/2185-news-agency/releases-en/49024-ipca-stays-at-0-36-in-november",
  },
  {
    iso3: "FRA", symbol: "FRA_CPI_DEC26", print: 2.8, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-15T07:45:00Z") / 1000),
    release_label: "Fri 15 Jan 2027 07:45 UTC (08:45 Paris)",
    release_estimated: false,
    settled_symbol: "FRA_CPI_YOY",
    source: "INSEE CPI, year-on-year, final November 2026",
    source_url: "https://www.insee.fr/en/statistiques/9189497",
  },
  {
    iso3: "MEX", symbol: "MEX_CPI_DEC26", print: 3.88, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-07T14:00:00Z") / 1000),
    release_label: "Thu 7 Jan 2027 (INEGI next monthly publication)",
    release_estimated: false,
    settled_symbol: "MEX_CPI_YOY",
    source: "INEGI INPC, annual inflation",
    source_url: "https://www.inegi.org.mx/contenidos/saladeprensa/boletines/2026/inpc/inpc_2q2026_12.pdf",
  },
  {
    iso3: "EGY", symbol: "EGY_CPI_DEC26", print: 14.1, period: "2026-11",
    release_ts: Math.floor(Date.parse("2027-01-10T16:00:00Z") / 1000),
    release_label: "Estimated Sun 10 Jan 2027 16:00 UTC",
    release_estimated: true,
    settled_symbol: "EGY_CPI_YOY",
    source: "CAPMAS Egypt CPI, annual rate for the republic",
    source_url: "https://www.capmas.gov.eg/mediaLanding/news/13581",
  },
];

function ladder(print, step) {
  const latest = Math.round(print * 10000);
  return { latest_scaled: latest, first_scaled: latest - 3 * step, step_scaled: step, count: 7, sigma_pp: Number(((step / 10000) * 1.4).toFixed(3)), seed_usdc: 40 };
}

export function buildMarkets() {
  const countries = JSON.parse(fs.readFileSync(path.join(ROOT, "data/countries.json"), "utf8")).countries;
  const byIso = Object.fromEntries(countries.map((c) => [c.iso3, c]));
  const chain = JSON.parse(fs.readFileSync(path.join(ROOT, "data/chain-indexes.json"), "utf8"));
  const seen = new Set(chain.map((r) => r.symbol));
  const markets = chain.map((r) => {
    const c = byIso[r.iso] || { name: r.iso, latest_inflation_frequency: "monthly" };
    return {
      symbol: r.symbol,
      iso3: r.iso,
      name: c.name || r.iso,
      region: regionOf.get(r.iso) || "Other",
      frequency: c.latest_inflation_frequency || "monthly",
      latest_scaled: r.latest,
      latest_period: c.latest_inflation_period || null,
      release_ts: r.release,
      release_label: new Date(r.release * 1000).toISOString().replace(".000Z", "Z"),
      release_estimated: !c.next_cpi_release_date,
      first_scaled: r.first,
      step_scaled: r.step,
      count: r.strikeCount,
      sigma_pp: Number(((r.step / 10000) * 1.2).toFixed(3)),
      seed_usdc: r.symbol.endsWith("_CPI_YOY") && ["US_CPI_YOY", "CN_CPI_YOY", "AR_CPI_YOY", "NG_CPI_YOY"].includes(r.symbol) ? 100 : 40,
      trading: true,
      source_note: `On-chain ladder. Latest print stored at creation ${(r.latest / 10000).toFixed(2)}%.`,
    };
  });
  const eligible = countries.filter((c) => !c.is_aggregate && ["monthly", "quarterly"].includes(c.latest_inflation_frequency) && c.latest_inflation_yoy != null);
  for (const c of eligible) {
    const symbol = `${c.iso3}_CPI_YOY`;
    if (seen.has(symbol) || ["USA", "CHN", "ARG", "NGA"].includes(c.iso3)) continue;
    if (chain.some((r) => r.iso === c.iso3)) continue;
    const step = stepFor(c.latest_inflation_yoy);
    const rel = releaseFor(c);
    markets.push({
      symbol,
      iso3: c.iso3,
      name: c.name,
      region: regionOf.get(c.iso3) || "Other",
      frequency: c.latest_inflation_frequency,
      latest_period: c.latest_inflation_period,
      ...ladder(c.latest_inflation_yoy, step),
      ...rel,
      trading: true,
      source_note: `Latest ${c.latest_inflation_yoy}% YoY is ${c.latest_inflation_period} (${c.latest_inflation_source}). Seven strikes centered on that print. ${rel.release_estimated ? "Release date is estimated from the print cadence." : "Release date is the dataset clock at 16:00 UTC."}`,
    });
    seen.add(symbol);
  }
  for (const roll of ROLLS) {
    if (seen.has(roll.symbol)) continue;
    const c = byIso[roll.iso3];
    const step = stepFor(roll.print);
    markets.push({
      symbol: roll.symbol,
      iso3: roll.iso3,
      name: c?.name || roll.iso3,
      region: regionOf.get(roll.iso3) || "Other",
      frequency: "monthly",
      latest_period: roll.period,
      ...ladder(roll.print, step),
      release_ts: roll.release_ts,
      release_label: roll.release_label,
      release_estimated: roll.release_estimated,
      trading: true,
      settled_symbol: roll.settled_symbol,
      settled_print: roll.print,
      settled_period: roll.period,
      settled_source: roll.source,
      settled_source_url: roll.source_url,
      source_note: `Next ladder after the ${roll.period} print of ${roll.print}% (${roll.source}).`,
    });
  }
  const doc = {
    note: "Live devnet ladders for monthly and quarterly CPI. Annual-only countries stay off the book. New ladders are seven strikes centered on the latest print. Scale 10000 = 1.00 percentage point.",
    prior_clamp: [0.04, 0.96],
    seed_usdc: 40,
    vault_usdc: 8000,
    max_leverage: 5,
    base_mm_bps: 1000,
    max_mm_bps: 5000,
    ramp_seconds: 259200,
    challenge_window_seconds: 600,
    markets,
  };
  const text = JSON.stringify(doc);
  fs.writeFileSync(path.join(ROOT, "data/markets.json"), text);
  fs.writeFileSync(path.join(ROOT, "web/data/markets.json"), text);
  console.log("markets", markets.length, "new rolls", ROLLS.length);
  return doc;
}

if (process.argv[1]?.endsWith("build-markets.mjs")) buildMarkets();
