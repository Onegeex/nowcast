import dataset from "@/data/countries.json";
import { Explorer, type Country } from "@/components/Explorer";

export default function HomePage() {
  const countries = (dataset.countries as Country[]).filter((c) => !c.is_aggregate);
  return <Explorer countries={countries} generatedAt={dataset.meta.generated_at} />;
}
