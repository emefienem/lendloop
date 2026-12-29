import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { MyRequests } from "./my-requests";

export const metadata: Metadata = { title: "My requests" };

export default async function MyRequestsPage() {
  await auth.protect();
  return (
    <>
      <PageHeader
        title="My requests"
        description="Tools you've asked to borrow."
      />
      <MyRequests />
    </>
  );
}
