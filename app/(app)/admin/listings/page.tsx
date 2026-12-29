import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { AdminListings } from "@/components/admin/admin-listings";

export const metadata: Metadata = { title: "Admin · Listings" };

export default async function AdminListingsPage() {
  await auth.protect();
  return <AdminListings />;
}
