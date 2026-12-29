import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { EditListing } from "./edit-listing";

export const metadata: Metadata = { title: "Edit listing" };

export default async function EditListingPage({
  params,
}: PageProps<"/listings/[toolId]/edit">) {
  await auth.protect();
  const { toolId } = await params;
  return (
    <>
      <PageHeader title="Edit listing" />
      <EditListing toolId={toolId} />
    </>
  );
}
