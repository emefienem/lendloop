import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { DashboardOverview } from "./dashboard-overview";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  await auth.protect();
  return <DashboardOverview />;
}
