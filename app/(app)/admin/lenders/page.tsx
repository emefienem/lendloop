import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { AdminLenders } from "@/components/admin/admin-lenders";

export const metadata: Metadata = { title: "Admin · Lenders" };

export default async function AdminLendersPage() {
  await auth.protect();
  return <AdminLenders />;
}
