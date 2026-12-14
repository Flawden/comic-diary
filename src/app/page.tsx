import { getDesignAppearance } from "@/shared/theme/design-server";
import HomePage from "@/modules/discovery/HomePage";
import CatalogPage from "@/modules/discovery/CatalogPage";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function Page({ searchParams }: Props) {
  const values = await searchParams;
  // Bookmarked catalog URLs remain usable after the home/catalog split.
  if ((await getDesignAppearance()).design === "classic" || ["q", "category", "sort", "series", "type", "format", "age"].some(key => values[key])) {
    return <CatalogPage searchParams={Promise.resolve(values)} />;
  }
  return <HomePage />;
}
