export type Country = {
  iso3: string;
  name: string;
  currency: string | null;
  is_aggregate?: boolean;
  latest_inflation_yoy: number | null;
  latest_inflation_period: string | null;
  latest_inflation_source?: string | null;
  latest_inflation_source_url?: string | null;
  food_inflation_yoy: number | null;
  food_inflation_period?: string | null;
  housing_utilities_inflation_yoy?: number | null;
  housing_utilities_period?: string | null;
  inflation_3m_change_pp?: number | null;
  usd_fx_rate: number | null;
  usd_fx_quote?: string | null;
  usd_fx_1y_change_pct: number | null;
  usd_fx_rate_date?: string | null;
  headline_issue: string | null;
  next_cpi_release_date: string | null;
  next_cpi_reference_period?: string | null;
  next_cpi_release_time_local?: string | null;
  next_cpi_release_publisher?: string | null;
  next_cpi_release_verification?: string | null;
  next_cpi_release_source_url?: string | null;
  suggested_market?: string | null;
  notes?: string | null;
  imf_2026_forecast?: number | null;
  gasoline_usd_per_litre?: number | null;
};

export function flagEmoji(iso2: string | undefined): string {
  if (!iso2 || iso2.length !== 2) return "";
  const chars = iso2.toUpperCase().split("");
  if (chars.some((c) => c < "A" || c > "Z")) return "";
  return String.fromCodePoint(...chars.map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

export function heatHex(yoy: number | null): string {
  if (yoy == null || Number.isNaN(yoy)) return "#2a2622";
  const t = Math.max(0, Math.min(1, (yoy + 2) / 42));
  const stops: [number, number, number][] = [
    [38, 92, 104],
    [232, 184, 92],
    [255, 106, 61],
    [196, 40, 58],
  ];
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = stops[i];
  const b = stops[i + 1];
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
