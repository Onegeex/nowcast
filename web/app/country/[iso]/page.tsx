import dataset from "@/data/countries.json";
import marketsDoc from "@/data/markets.json";
import { CountryBrief } from "@/components/CountryBrief";
import { MarketTerminal } from "@/components/MarketTerminal";
import type { Country } from "@/lib/types";
import { notFound } from "next/navigation";

export function generateStaticParams() {
  return (dataset.countries as Country[])
    .filter((c) => !c.is_aggregate)
    .map((c) => ({ iso: c.iso3 }));
}

export default async function CountryPage({ params }: { params: Promise<{ iso: string }> }) {
  const { iso } = await params;
  const code = iso.toUpperCase();
  const country = (dataset.countries as Country[]).find((c) => c.iso3 === code && !c.is_aggregate);
  if (!country) notFound();
  const market = marketsDoc.markets.find((m) => m.iso3 === code);
  if (market) return <MarketTerminal country={country} market={market} />;
  return <CountryBrief country={country} />;
}
