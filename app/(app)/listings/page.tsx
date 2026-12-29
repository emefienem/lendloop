import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { MyListings } from "./my-listings";

export const metadata: Metadata = { title: "My listings" };

export default async function MyListingsPage() {
  await auth.protect();
  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you're lending. Paused listings stay hidden from others."
        actions={
          <Button asChild>
            <Link href="/listings/new">List a tool</Link>
          </Button>
        }
      />
      <MyListings />
    </>
  );
}
