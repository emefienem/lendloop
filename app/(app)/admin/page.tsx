import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { AdminLoans } from "@/components/admin/admin-loans";
import type { LoanStatus } from "@/convex/lib/validators";

export const metadata: Metadata = { title: "Admin · Loans" };

const STATUSES: LoanStatus[] = ["active", "overdue", "returned", "cancelled"];

export default async function AdminLoansPage({
  searchParams,
}: PageProps<"/admin">) {
  await auth.protect();
  const { status } = await searchParams;
  const selected = STATUSES.find((s) => s === status);
  return <AdminLoans status={selected} />;
}
