import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { NewListing } from "./new-listing";

export const metadata: Metadata = { title: "List a tool" };

export default async function NewListingPage() {
  await auth.protect();
  return (
    <>
      <PageHeader
        title="List a tool"
        description="Only signed-in neighbours see the description. Visitors see the name and category."
      />
      <NewListing />
    </>
  );
}
