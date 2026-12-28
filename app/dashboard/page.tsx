import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { IdentityCheck } from "./identity-check";

export const metadata: Metadata = { title: "Dashboard" };

// Placeholder until the dashboard is built; confirms Convex sees the
// Clerk identity (Phase 3 gate).
export default async function DashboardPage() {
  await auth.protect();
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-12">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
      <IdentityCheck />
    </main>
  );
}
