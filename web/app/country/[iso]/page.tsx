import dataset from "@/data/countries.json";
import { MarketDesk } from "@/components/MarketDesk";
import type { Country } from "@/components/Explorer";
import { notFound } from "next/navigation";

export function generateStaticParams() {
  return (dataset.countries as Country[])
    .filter((c) => !c.is_aggregate)
    .map((c) => ({ iso: c.iso3 }));
}

export default async function CountryPage({ params }: { params: Promise<{ iso: string }> }) {
  const { iso } = await params;
  const country = (dataset.countries as Country[]).find((c) => c.iso3 === iso && !c.is_aggregate);
  if (!country) notFound();
  return <MarketDesk country={country} />;
}
