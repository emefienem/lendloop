import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { BrowseTools } from "@/components/tools/browse-tools";
import { CategoryFilter } from "@/components/tools/category-filter";
import { isToolCategory } from "@/lib/tool-labels";

export const metadata: Metadata = { title: "Browse tools" };

export default async function BrowseToolsPage({
  searchParams,
}: PageProps<"/tools">) {
  await auth.protect();
  const { category } = await searchParams;
  // Unknown values fall back to "all"; the server validates again anyway.
  const selected = isToolCategory(category) ? category : undefined;

  return (
    <>
      <PageHeader
        title="Browse tools"
        description="Tools your neighbours are lending right now."
      />
      <CategoryFilter selected={selected} />
      <BrowseTools category={selected} />
    </>
  );
}
