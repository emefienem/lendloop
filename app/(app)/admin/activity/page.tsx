import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { AdminActivity } from "@/components/admin/admin-activity";

export const metadata: Metadata = { title: "Admin · Activity" };

export default async function AdminActivityPage() {
  await auth.protect();
  return <AdminActivity />;
}
