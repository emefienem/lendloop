import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { LoanDetails } from "./loan-details";

export const metadata: Metadata = { title: "Loan details" };

export default async function LoanDetailsPage({
  params,
}: PageProps<"/loans/[loanId]">) {
  await auth.protect();
  const { loanId } = await params;
  return <LoanDetails loanId={loanId} />;
}
