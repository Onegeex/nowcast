#!/usr/bin/env python3
"""
Nowcast global cost-of-living dataset builder.

Pulls REAL data only from free public sources, never invents values (unknown = null):
  - IMF CPI dataset (SDMX API): monthly / quarterly / annual CPI YoY, all-items, plus food (CP01) and
    housing/utilities (CP04) components where published.
  - IMF DataMapper (WEO) PCPIPCH: annual average inflation incl. 2026 projection.
  - World Bank WDI FP.CPI.TOTL.ZG: annual inflation (fallback).
  - Frankfurter API v2 (ECB reference + central-bank rates): USD FX rate now and 1 year ago.
  - open.er-api.com: second FX source, used only for cross-checking.
  - PetrolCast fuel-prices compilation (CC BY 4.0, official publishers): gasoline pump prices.
  - Eurostat prc_hicp_minr: euro-area HICP (incl. flash estimate).
  - curated_inputs.json: hand-verified national CPI prints and official CPI release calendars.

Outputs (same folder): countries.json, countries.csv, sources.md, raw/ (downloaded snapshots).
Usage: python3 fetch.py [--offline]   (--offline reuses raw/ snapshots)
"""
import csv, io, json, os, sys, math, datetime, subprocess, collections

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw")
os.makedirs(RAW, exist_ok=True)
OFFLINE = "--offline" in sys.argv
TODAY = datetime.date.today()
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
FETCH_LOG = []  # (name, url, status, bytes, fetched_at)

IMF_CPI = "https://api.imf.org/external/sdmx/2.1/data/IMF.STA,CPI/{key}?startPeriod={start}"

SOURCES = {
    "imf_cpi_monthly": (IMF_CPI.format(key="*.CPI._T.*.M", start="2025-01"), "imf_cpi_monthly.csv", {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}),
    "imf_cpi_quarterly": (IMF_CPI.format(key="*.CPI._T.YOY_PCH_PA_PT.Q", start="2025-Q1"), "imf_cpi_q.csv", {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}),
    "imf_cpi_annual": (IMF_CPI.format(key="*.CPI._T.YOY_PCH_PA_PT.A", start="2023"), "imf_cpi_a.csv", {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}),
    "imf_cpi_components": (IMF_CPI.format(key="*.CPI.CP01+CP04.YOY_PCH_PA_PT.M", start="2025-01"), "imf_cpi_food_housing.csv", {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}),
    "imf_hicp_euroarea": (IMF_CPI.format(key="G163.HICP._T.YOY_PCH_PA_PT.M", start="2026-01"), "imf_hicp_ea.csv", {"Accept": "application/vnd.sdmx.data+csv;version=1.0.0"}),
    "imf_datamapper_pcpipch": ("https://www.imf.org/external/datamapper/api/v1/PCPIPCH", "imf_pcpipch.json", {}),
    "imf_datamapper_countries": ("https://www.imf.org/external/datamapper/api/v1/countries", "imf_countries.json", {}),
    "worldbank_cpi_annual": ("https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG?format=json&per_page=20000&date=2020:2026", "wb_cpi.json", {}),
    "worldbank_countries": ("https://api.worldbank.org/v2/country?format=json&per_page=400", "wb_countries.json", {}),
    "frankfurter_fx_latest": ("https://api.frankfurter.dev/v2/rates?base=USD", "fx_now.json", {}),
    "erapi_fx_latest": ("https://open.er-api.com/v6/latest/USD", "erapi.json", {}),
    "eurostat_hicp_ea": ("https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr?format=JSON&unit=RCH_A&coicop18=TOTAL&geo=EA&sinceTimePeriod=2026-06", "eurostat_hicp.json", {}),
    "petrolcast_fuel": ("https://huggingface.co/datasets/PetrolCast/fuel-prices/resolve/main/data/fuel_prices.csv", "petrolcast.csv", {}),
    "country_currency_map": ("https://raw.githubusercontent.com/mledoze/countries/master/countries.json", "countries.json", {}),
}


def fetch(name, url, fname, headers=None):
    path = os.path.join(RAW, fname)
    use_ua = "imf.org" not in url  # IMF blocks browser-like UA strings; plain curl UA works
    if OFFLINE and os.path.exists(path):
        FETCH_LOG.append((name, url, "cached", os.path.getsize(path), datetime.datetime.fromtimestamp(os.path.getmtime(path)).isoformat(timespec="seconds")))
        return path
    cmd = ["curl", "-sL", "-m", "240"] + (["-A", UA] if use_ua else []) + ["-o", path, "-w", "%{http_code} %{size_download}"]
    for k, v in (headers or {}).items():
        cmd += ["-H", f"{k}: {v}"]
    cmd.append(url)
    r = subprocess.run(cmd, capture_output=True, text=True)
    status = r.stdout.strip()
    if fname.endswith(".json"):
        ok = False
        for attempt in range(3):
            try:
                json.load(open(path)); ok = True; break
            except Exception:
                subprocess.run(cmd, capture_output=True, text=True)
        if not ok:
            status += " INVALID_JSON"
    FETCH_LOG.append((name, url, status, os.path.getsize(path) if os.path.exists(path) else 0, datetime.datetime.now().isoformat(timespec="seconds")))
    return path


def fetch_fx_date(d):
    return fetch(f"frankfurter_fx_{d}", f"https://api.frankfurter.dev/v2/rates?base=USD&date={d}", f"fx_{d}.json")


# ---------------------------------------------------------------- helpers
def read_sdmx_csv(path):
    with open(path, encoding="utf-8-sig") as f:
        return [r for r in csv.DictReader(f) if r.get("TIME_PERIOD") and r.get("OBS_VALUE") not in (None, "")]


def series_by_country(rows, transformation, coicop=None, index_type="CPI"):
    d = collections.defaultdict(dict)
    for r in rows:
        if r.get("TYPE_OF_TRANSFORMATION") != transformation:
            continue
        if coicop and r.get("COICOP_1999") != coicop:
            continue
        if index_type and r.get("INDEX_TYPE") != index_type:
            continue
        d[r["COUNTRY"]][r["TIME_PERIOD"]] = float(r["OBS_VALUE"])
    return d


def latest_of(series):
    if not series:
        return None
    t = max(series)
    return t, series[t]


def month_label(t):  # '2026-M10' -> '2026-10'
    return t.replace("-M", "-") if "-M" in t else t


def month_order(period):
    """Sortable key for period strings '2026-10', '2026-Q3', '2025'."""
    if period is None:
        return -1
    p = period.replace("-M", "-")
    if "-Q" in p:
        y, q = p.split("-Q")
        return int(y) * 12 + int(q) * 3
    if "-" in p:
        y, m = p.split("-")[:2]
        return int(y) * 12 + int(m)
    return int(p) * 12 + 12


def rnd(x, n=2):
    return None if x is None else round(x, n)


# ---------------------------------------------------------------- main build
def main():
    paths = {k: fetch(k, *v) for k, v in SOURCES.items()}
    one_year_ago = (TODAY - datetime.timedelta(days=365)).isoformat()
    paths["frankfurter_fx_1y"] = fetch_fx_date(one_year_ago)
    checkpoints = [(TODAY - datetime.timedelta(days=d)).isoformat() for d in (300, 210, 120, 45)]
    for d in checkpoints:
        paths[f"frankfurter_fx_{d}"] = fetch_fx_date(d)

    curated = json.load(open(os.path.join(HERE, "curated_inputs.json")))

    # ---- country universe: World Bank economies (non-aggregates) + Taiwan
    wb_c = json.load(open(paths["worldbank_countries"]))[1]
    universe = {c["id"]: c["name"] for c in wb_c if c["region"]["id"] != "NA"}
    imf_names = {k: v.get("label") for k, v in json.load(open(paths["imf_datamapper_countries"]))["countries"].items()}
    universe.setdefault("TWN", imf_names.get("TWN", "Taiwan"))
    name_fix = {"CHI": "Channel Islands", "PSE": "West Bank and Gaza", "XKX": "Kosovo", "TWN": "Taiwan"}
    import re as _re
    for k in list(universe):
        universe[k] = _re.sub(r", (RB|Islamic Rep\.|Arab Rep\.|Rep\.|Fed\. Rep\.|Dem\. Rep\.|Arab Rep|Islamic Republic|Bolivarian Republic)$", "", universe[k])
    name_fix.update({"COD": "DR Congo", "COG": "Congo", "KGZ": "Kyrgyzstan", "LAO": "Laos", "SVK": "Slovakia", "KOR": "South Korea", "VNM": "Vietnam", "RUS": "Russia", "SYR": "Syria", "YEM": "Yemen", "IRN": "Iran", "VEN": "Venezuela", "EGY": "Egypt", "TUR": "Turkiye", "BHS": "Bahamas", "GMB": "Gambia", "HKG": "Hong Kong", "MAC": "Macao"})
    for k, v in name_fix.items():
        if k in universe:
            universe[k] = v

    # ---- currency map
    ml = json.load(open(paths["country_currency_map"]))
    cur = {}
    for c in ml:
        codes = list((c.get("currencies") or {}).keys())
        cur[c["cca3"]] = codes[0] if codes else None
    cur["XKX"] = "EUR"   # mledoze uses UNK for Kosovo
    cur["CHI"] = "GBP"   # Channel Islands
    # Legal-tender realities where mledoze lists several currencies first by alphabet:
    cur_override = {"ZWE": "ZWG", "PSE": "ILS", "PAN": "USD", "SLV": "USD", "ECU": "USD", "TLS": "USD", "FSM": "USD", "MHL": "USD", "PLW": "USD"}
    cur.update({k: v for k, v in cur_override.items() if k in universe})

    # ---- inflation sources
    mrows = read_sdmx_csv(paths["imf_cpi_monthly"])
    m_yoy = series_by_country(mrows, "YOY_PCH_PA_PT", "_T")
    m_ix = series_by_country(mrows, "IX", "_T")
    q_yoy = series_by_country(read_sdmx_csv(paths["imf_cpi_quarterly"]), "YOY_PCH_PA_PT", "_T")
    a_yoy = series_by_country(read_sdmx_csv(paths["imf_cpi_annual"]), "YOY_PCH_PA_PT", "_T")
    comp_rows = read_sdmx_csv(paths["imf_cpi_components"])
    food = series_by_country(comp_rows, "YOY_PCH_PA_PT", "CP01")
    hous = series_by_country(comp_rows, "YOY_PCH_PA_PT", "CP04")
    weo = json.load(open(paths["imf_datamapper_pcpipch"]))["values"]["PCPIPCH"]
    wb = json.load(open(paths["worldbank_cpi_annual"]))
    wb_last_updated = wb[0].get("lastupdated")
    wb_yoy = collections.defaultdict(dict)
    for r in wb[1]:
        if r["value"] is not None and r["countryiso3code"]:
            wb_yoy[r["countryiso3code"]][r["date"]] = r["value"]

    imf_cpi_url = "https://data.imf.org/en/datasets/IMF.STA:CPI"
    weo_url = "https://www.imf.org/external/datamapper/PCPIPCH@WEO"
    wb_url = "https://data.worldbank.org/indicator/FP.CPI.TOTL.ZG"

    # ---- FX
    def fx_load(p):
        try:
            return {x["quote"]: x for x in json.load(open(p)) if isinstance(x, dict) and x.get("quote")}
        except Exception:
            return {}
    fx_now = fx_load(paths["frankfurter_fx_latest"])
    fx_1y = fx_load(paths["frankfurter_fx_1y"])
    fx_checks = [fx_load(paths[f"frankfurter_fx_{d}"]) for d in checkpoints]
    er = json.load(open(paths["erapi_fx_latest"]))
    er_rates = er.get("rates", {})

    # ---- fuel (PetrolCast)
    fuel_rows = list(csv.DictReader(open(paths["petrolcast_fuel"], encoding="utf-8")))
    iso2to3 = {c["cca2"]: c["cca3"] for c in ml}
    iso2to3.update({"XK": "XKX", "GB": "GBR"})
    fuel_latest = {}
    for r in fuel_rows:
        if r["fuel"] != "petrol" or r["unit"] != "L":
            continue
        if r["region"] not in ("national", "delhi", "bangkok"):
            continue
        k = r["country_code"]
        if k not in fuel_latest or r["date"] > fuel_latest[k]["date"]:
            fuel_latest[k] = r
    fuel_fx_cache = {}

    def fx_on(date, ccy):
        if ccy == "USD":
            return 1.0, date
        if date not in fuel_fx_cache:
            p = fetch_fx_date(date)
            fuel_fx_cache[date] = fx_load(p)
        x = fuel_fx_cache[date].get(ccy)
        return (x["rate"], x["date"]) if x else (None, None)

    # ---- curated
    overrides = {o["iso3"]: o for o in curated.get("national_cpi_overrides", [])}
    releases = {}
    for r in curated.get("release_calendar", []):
        releases.setdefault(r["iso3"], []).append(r)

    out = []
    codes = sorted(universe) 
    for iso3 in codes:
        row = collections.OrderedDict()
        row["iso3"] = iso3
        row["name"] = universe[iso3]
        row["currency"] = cur.get(iso3)
        row["is_aggregate"] = False

        # candidates for latest inflation
        cands = []
        lt = latest_of(m_yoy.get(iso3))
        if lt:
            cands.append(dict(value=lt[1], period=month_label(lt[0]), frequency="monthly", source="IMF CPI dataset (monthly, all-items, YoY)", source_url=imf_cpi_url))
        else:
            # derive YoY from the all-items index if the YoY series is missing but index exists
            ix = m_ix.get(iso3, {})
            if ix:
                t = max(ix); y, m = t.split("-M"); py = f"{int(y)-1}-M{m}"
                if py in ix:
                    cands.append(dict(value=(ix[t] / ix[py] - 1) * 100, period=month_label(t), frequency="monthly", source="IMF CPI dataset (monthly index, YoY computed)", source_url=imf_cpi_url))
        lt = latest_of(q_yoy.get(iso3))
        if lt:
            cands.append(dict(value=lt[1], period=lt[0], frequency="quarterly", source="IMF CPI dataset (quarterly, all-items, YoY)", source_url=imf_cpi_url))
        lt = latest_of(a_yoy.get(iso3))
        if lt:
            cands.append(dict(value=lt[1], period=lt[0], frequency="annual", source="IMF CPI dataset (annual average, YoY)", source_url=imf_cpi_url))
        lt = latest_of(wb_yoy.get(iso3))
        if lt:
            cands.append(dict(value=lt[1], period=lt[0], frequency="annual", source=f"World Bank WDI FP.CPI.TOTL.ZG (annual; DB updated {wb_last_updated})", source_url=wb_url))
        w = weo.get(iso3, {})
        actual_years = [y for y in w if y.isdigit() and int(y) <= 2025]
        if actual_years:
            y = max(actual_years)
            cands.append(dict(value=w[y], period=y, frequency="annual", source="IMF DataMapper WEO PCPIPCH (annual average)", source_url=weo_url))

        freq_rank = {"monthly": 3, "quarterly": 2, "annual": 1}
        best = None
        for c in cands:
            if best is None or (month_order(c["period"]), freq_rank[c["frequency"]]) > (month_order(best["period"]), freq_rank[best["frequency"]]):
                best = c
        if iso3 in overrides:
            o = overrides[iso3]
            if best is None or month_order(o["period"]) > month_order(best["period"]) or (month_order(o["period"]) == month_order(best["period"]) and o["verification"].startswith("official")):
                best = dict(value=o["value"], period=o["period"], frequency=o["frequency"], source=o["measure"] + " — " + o["verification"], source_url=o["source_url"])
        row["latest_inflation_yoy"] = (best["value"] if iso3 in overrides and best["source_url"] == overrides[iso3]["source_url"] and best["period"] == overrides[iso3]["period"] else rnd(best["value"])) if best else None
        row["latest_inflation_period"] = best["period"] if best else None
        row["latest_inflation_frequency"] = best["frequency"] if best else None
        row["latest_inflation_source"] = best["source"] if best else None
        row["latest_inflation_source_url"] = best["source_url"] if best else None
        stale_cut = month_order("2026-06")
        row["latest_inflation_stale"] = (best is not None and month_order(best["period"]) < stale_cut)

        row["imf_2026_forecast"] = rnd(w.get("2026")) if w.get("2026") is not None else None
        row["imf_2026_forecast_note"] = "IMF WEO annual-average inflation projection for 2026 (DataMapper PCPIPCH; latest WEO = October 2026)" if row["imf_2026_forecast"] is not None else None

        # components
        f = latest_of(food.get(iso3))
        h = latest_of(hous.get(iso3))
        comp_cut = month_order("2026-06")
        f_ok = f is not None and month_order(month_label(f[0])) >= comp_cut
        h_ok = h is not None and month_order(month_label(h[0])) >= comp_cut
        row["food_inflation_yoy"] = rnd(f[1]) if f_ok else None
        row["food_inflation_period"] = month_label(f[0]) if f_ok else None
        row["housing_utilities_inflation_yoy"] = rnd(h[1]) if h_ok else None
        row["housing_utilities_period"] = month_label(h[0]) if h_ok else None
        if iso3 in overrides and overrides[iso3].get("extra", {}).get("food_inflation_yoy") is not None:
            row["food_inflation_yoy"] = overrides[iso3]["extra"]["food_inflation_yoy"]
            row["food_inflation_period"] = overrides[iso3]["period"]

        # trend: change over the last 3 monthly observations (percentage points)
        s = m_yoy.get(iso3, {})
        ts = sorted(s)
        row["inflation_3m_change_pp"] = rnd(s[ts[-1]] - s[ts[-4]]) if len(ts) >= 4 else None

        # FX
        ccy = row["currency"]
        fxn = fx_now.get(ccy) if ccy else None
        fxo = fx_1y.get(ccy) if ccy else None
        row["usd_fx_rate"] = fxn["rate"] if fxn else (1.0 if ccy == "USD" else None)
        row["usd_fx_rate_date"] = fxn["date"] if fxn else None
        row["usd_fx_quote"] = f"{ccy} per 1 USD" if ccy else None
        chg = None
        note = None
        if fxn and fxo and fxo["rate"]:
            chg = (fxn["rate"] / fxo["rate"] - 1) * 100
            seq = [fxo["rate"]] + [c[ccy]["rate"] for c in fx_checks if ccy in c] + [fxn["rate"]]
            for i in range(len(seq) - 1):
                if seq[i] and (seq[i + 1] / seq[i] > 2.5 or seq[i + 1] / seq[i] < 0.4):
                    note = "1y change unreliable: series has a >2.5x step (redenomination or source/regime change)"
                    break
        elif ccy == "USD":
            chg = 0.0
        # cross-check with open.er-api
        er_v = er_rates.get(ccy) if ccy else None
        row["usd_fx_1y_change_pct"] = rnd(chg) if note is None else None
        row["usd_fx_1y_base_date"] = fxo["date"] if fxo else None
        row["fx_note"] = note
        if fxn and er_v and fxn["rate"]:
            diff = abs(er_v / fxn["rate"] - 1) * 100
            if diff > 10:
                row["fx_note"] = ((row["fx_note"] + "; ") if row["fx_note"] else "") + f"FX sources disagree by {diff:.0f}% (Frankfurter {fxn['rate']} vs open.er-api {round(er_v,4)})"
        row["usd_fx_source_url"] = "https://api.frankfurter.dev/v2/rates?base=USD" if fxn else None

        # fuel
        iso2 = next((k for k, v in iso2to3.items() if v == iso3), None)
        fr = fuel_latest.get(iso2) if iso2 else None
        row["gasoline_usd_per_litre"] = None
        row["gasoline_price_date"] = None
        row["gasoline_source"] = None
        if fr and fr["date"] >= "2026-01-01":
            rate, rdate = fx_on(fr["date"], fr["currency"])
            if rate:
                row["gasoline_usd_per_litre"] = round(float(fr["price"]) / rate, 3)
                row["gasoline_price_date"] = fr["date"]
                row["gasoline_source"] = f"PetrolCast fuel-prices ({fr['source']}), {fr['price']} {fr['currency']}/L" + (f", region {fr['region']}" if fr["region"] != "national" else "") + (f"; converted at Frankfurter {fr['currency']}/USD {rate} ({rdate})" if fr["currency"] != "USD" else "")

        # release calendar
        rel = sorted(releases.get(iso3, []), key=lambda r: r["release_date"])
        upcoming = [r for r in rel if r["release_date"] >= TODAY.isoformat()]
        nr = upcoming[0] if upcoming else None
        row["next_cpi_release_date"] = nr["release_date"] if nr else None
        row["next_cpi_reference_period"] = nr["reference_period"] if nr else None
        row["next_cpi_release_time_local"] = nr.get("time_local") if nr else None
        row["next_cpi_release_publisher"] = nr["publisher"] if nr else None
        row["next_cpi_release_source_url"] = nr["source_url"] if nr else None
        row["next_cpi_release_verification"] = nr["verification"] if nr else None

        out.append(row)

    # ---- Euro area aggregate row
    ea = collections.OrderedDict()
    ea["iso3"] = "EMU"; ea["name"] = "Euro area (aggregate)"; ea["currency"] = "EUR"; ea["is_aggregate"] = True
    try:
        es = json.load(open(paths["eurostat_hicp_ea"]))
        tindex = es["dimension"]["time"]["category"]["index"]
        vals = es["value"]
        pairs = sorted([(t, vals[str(i)]) for t, i in tindex.items() if str(i) in vals])
        t, v = pairs[-1]
        ea["latest_inflation_yoy"] = v; ea["latest_inflation_period"] = t; ea["latest_inflation_frequency"] = "monthly"
        ea["latest_inflation_source"] = "Eurostat HICP annual rate of change (flash estimate for latest month)"; ea["latest_inflation_source_url"] = "https://ec.europa.eu/eurostat/databrowser/view/prc_hicp_minr/default/table"
    except Exception:
        pass
    ea["imf_2026_forecast"] = None
    rel = sorted(releases.get("EMU", []), key=lambda r: r["release_date"])
    up = [r for r in rel if r["release_date"] >= TODAY.isoformat()]
    if up:
        nr = up[0]
        ea.update({"next_cpi_release_date": nr["release_date"], "next_cpi_reference_period": nr["reference_period"], "next_cpi_release_time_local": nr.get("time_local"),
                   "next_cpi_release_publisher": nr["publisher"], "next_cpi_release_source_url": nr["source_url"], "next_cpi_release_verification": nr["verification"]})
    out.append(ea)

    # ---- headline issue & suggested market
    for row in out:
        row["headline_issue"], row["headline_issue_basis"] = headline_issue(row)
        row["notes"] = curated.get("us_cpi_note", {}).get("text") if row["iso3"] == "USA" else None
        row["suggested_market"] = suggested_market(row)

    # write
    meta = {
        "generated_at": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
        "timezone_note": "box local time Africa/Lagos (WAT, UTC+1)",
        "rows": len(out),
        "definitions": {
            "latest_inflation_yoy": "Most recent available CPI YoY %: monthly if available, else quarterly, else annual; a newer verified national print overrides IMF (see latest_inflation_source).",
            "usd_fx_rate": "Units of local currency per 1 USD (Frankfurter v2).",
            "usd_fx_1y_change_pct": "Percent change in local-currency-per-USD over ~1 year; positive = local currency weakened vs USD.",
            "gasoline_usd_per_litre": "Retail petrol price per litre converted to USD with Frankfurter rate on the price date.",
        },
    }
    with open(os.path.join(HERE, "countries.json"), "w") as f:
        json.dump({"meta": meta, "countries": out}, f, indent=2, ensure_ascii=False)
    cols = []
    for r in out:
        for k in r:
            if k not in cols:
                cols.append(k)
    with open(os.path.join(HERE, "countries.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=cols)
        w.writeheader()
        for r in out:
            w.writerow({k: ("" if r.get(k) is None else r.get(k)) for k in cols})
    write_sources()
    print(f"wrote {len(out)} rows")


def _period_text(p, freq):
    if p is None:
        return ""
    if freq == "monthly" and "-" in p:
        y, m = p.split("-")[:2]
        return datetime.date(int(y), int(m), 1).strftime("%b %Y")
    if freq == "quarterly":
        return p.replace("-", " ")
    return f"{p} annual avg"


def _level(v):
    if v >= 50: return "hyperinflation-level inflation"
    if v >= 20: return "very high inflation"
    if v >= 10: return "high inflation"
    if v >= 5: return "elevated inflation"
    if v >= 3: return "moderate inflation"
    if v >= 0: return "low inflation"
    return "deflation"


def headline_issue(row):
    """Rule-based, data-grounded one-liner. Returns (text, basis)."""
    inf = row.get("latest_inflation_yoy")
    per = row.get("latest_inflation_period")
    freq = row.get("latest_inflation_frequency")
    stale = bool(row.get("latest_inflation_stale"))
    fx = row.get("usd_fx_1y_change_pct")
    food = row.get("food_inflation_yoy")
    hous = row.get("housing_utilities_inflation_yoy")
    ccy = row.get("currency") or "currency"
    if row.get("is_aggregate"):
        return f"euro-area inflation {inf}% YoY ({_period_text(per, freq)}, HICP flash)", "Eurostat"
    if inf is None and (fx is None or abs(fx) < 8 or ccy == "USD"):
        extra = f"; {ccy}/USD {row.get('usd_fx_rate')}" if fx is not None and ccy != "USD" else ""
        return "no recent inflation data in free sources" + extra, "none"
    basis = "latest available inflation print"
    if stale and row.get("imf_2026_forecast") is not None:
        inf_used = row["imf_2026_forecast"]
        inf_txt = f"IMF 2026 projection {inf_used}%; last print {inf}% {_period_text(per, freq)}"
        basis = "IMF WEO 2026 projection (latest print is stale)"
    elif inf is not None:
        inf_used = inf
        inf_txt = f"{inf}% YoY, {_period_text(per, freq)}" + (", stale" if stale else "")
    else:
        inf_used = None; inf_txt = ""
    primary = f"{_level(inf_used)} ({inf_txt})" if inf_used is not None else None
    fx_part = None
    if fx is not None:
        if fx >= 8:
            fx_part = f"{ccy} down {fx}% vs USD in 1y"
        elif fx <= -8:
            fx_part = f"{ccy} up {abs(fx)}% vs USD in 1y"
    comp_part = None
    base = inf_used if inf_used is not None else 0
    if food is not None and food >= max(8, base + 3):
        comp_part = f"food inflation {food}% ({_period_text(row.get('food_inflation_period'), 'monthly')})"
    elif hous is not None and hous >= max(8, base + 3):
        comp_part = f"housing/utilities inflation {hous}% ({_period_text(row.get('housing_utilities_period'), 'monthly')})"
    if fx_part and fx is not None and fx >= 20:
        ordered = [fx_part, primary, comp_part]
    else:
        ordered = [primary, fx_part, comp_part]
    txt = "; ".join([p for p in ordered if p]) or "no recent inflation data in free sources"
    return txt, basis


def _round_to(x, step):
    return round(round(x / step) * step, 2)


def suggested_market(row):
    inf = row.get("latest_inflation_yoy")
    if inf is None or row.get("latest_inflation_frequency") != "monthly" or row.get("latest_inflation_stale"):
        fx = row.get("usd_fx_rate"); chg = row.get("usd_fx_1y_change_pct"); ccy = row.get("currency")
        if fx and ccy and ccy != "USD" and chg is not None and abs(chg) >= 5:
            step = 10 ** (math.floor(math.log10(fx)) - 1)
            lo = _round_to(fx * 0.95, step); hi = _round_to(fx * 1.05, step)
            return f"{row['name']} {ccy}/USD end-Dec 2026 (latest {fx}), ladder {lo:g}-{hi:g} step {step:g}"
        return None
    p = row.get("latest_inflation_period")
    y, m = int(p[:4]), int(p[5:7])
    nxt = (y * 12 + m)  # month index of the NEXT unreleased period = latest + 1
    ref_txt = None
    ref = row.get("next_cpi_reference_period")
    if ref:
        import re as _re2
        mref = _re2.match(r"([A-Z][a-z]{2}) (\d{4})", ref)
        if mref:
            ry = int(mref.group(2)); rm = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].index(mref.group(1)) + 1
            if ry * 12 + rm > y * 12 + m or (row.get("is_aggregate") and ry * 12 + rm == y * 12 + m):
                ref_txt = ref
    if ref_txt is None:
        m2 = m + 1; y2 = y
        if m2 == 13:
            m2 = 1; y2 += 1
        ref_txt = datetime.date(y2, m2, 1).strftime("%b %Y")
    step = 0.1 if inf < 5 else (0.5 if inf < 15 else (1.0 if inf < 50 else 5.0))
    center = _round_to(inf, step)
    lo = round(center - 3 * step, 2); hi = round(center + 3 * step, 2)
    fmt = (lambda v: f"{v:.1f}") if step < 1 else (lambda v: f"{v:g}")
    return f"{row['name']} CPI YoY {ref_txt} print, ladder {fmt(lo)}-{fmt(hi)}% step {step:g}% (latest {inf}% for {_period_text(p, 'monthly')})"


def write_sources():
    lines = ["# Nowcast data sources", "", f"Generated {datetime.datetime.now().astimezone().isoformat(timespec='seconds')} (Africa/Lagos, WAT).", "",
             "| Source | URL | HTTP status / bytes | Fetched at (WAT) | Used for |", "|---|---|---|---|---|"]
    use = {
        "imf_cpi_monthly": "Latest monthly CPI YoY (all-items) and index; 3-month trend",
        "imf_cpi_quarterly": "Quarterly CPI YoY fallback (e.g. New Zealand, Australia-type quarterly reporters)",
        "imf_cpi_annual": "Annual CPI YoY fallback",
        "imf_cpi_components": "Food (CP01) and housing/utilities (CP04) YoY components",
        "imf_hicp_euroarea": "Euro-area HICP cross-check",
        "imf_datamapper_pcpipch": "IMF WEO annual-average inflation incl. 2026 projection",
        "imf_datamapper_countries": "IMF country names",
        "worldbank_cpi_annual": "World Bank annual inflation fallback",
        "worldbank_countries": "Country universe (non-aggregate economies)",
        "frankfurter_fx_latest": "USD FX rates (latest)",
        "erapi_fx_latest": "Second FX source for cross-checking",
        "eurostat_hicp_ea": "Euro-area HICP incl. Nov 2026 flash",
        "petrolcast_fuel": "Gasoline pump prices (CC BY 4.0 compilation of official publishers)",
        "country_currency_map": "Country -> currency codes (mledoze/countries)",
    }
    for name, url, status, size, ts in FETCH_LOG:
        u = use.get(name, "USD FX historical (1y change, redenomination checks, fuel conversion)")
        lines.append(f"| {name} | {url} | {status.split()[0] if status else ''} / {size} | {ts} | {u} |")
    lines += ["", "## Curated release calendar and national prints", "",
              "Each curated entry below is transcribed from the cited page; `verification` says whether the statistics office's own page/PDF was read ('official'), whether it comes from livinginflation.org citing the office ('calendar aggregator'), or from news/secondary calendars ('secondary', treat as expected).", "",
              "| Country | Release date | Reference period | Publisher | Source | Verification |", "|---|---|---|---|---|---|"]
    try:
        cur = json.load(open(os.path.join(HERE, "curated_inputs.json")))
        for r in sorted(cur.get("release_calendar", []), key=lambda r: r["release_date"]):
            lines.append(f"| {r['iso3']} | {r['release_date']} | {r['reference_period']} | {r['publisher']} | {r['source_url']} | {r['verification']} |")
        lines += ["", "| Country | Newer national CPI print | Period | Source | Verification |", "|---|---|---|---|---|"]
        for o in cur.get("national_cpi_overrides", []):
            lines.append(f"| {o['iso3']} | {o['value']}% | {o['period']} | {o['source_url']} | {o['verification']} |")
    except Exception as e:
        lines.append(f"(curated inputs not readable: {e})")
    with open(os.path.join(HERE, "sources.md"), "w") as f:
        f.write("\n".join(lines))


if __name__ == "__main__":
    main()
