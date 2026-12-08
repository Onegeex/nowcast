import dataset from "@/data/countries.json";
import { Landing } from "@/components/Landing";
import type { Country } from "@/lib/types";

export default function HomePage() {
  const countries = (dataset.countries as Country[]).filter((c) => !c.is_aggregate);
  return <Landing countries={countries} generatedAt={dataset.meta.generated_at} />;
}
