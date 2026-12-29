import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { ActiveLoans, LoanHistory } from "./loan-lists";

export const metadata: Metadata = { title: "Loans" };

const VIEWS = [
  { value: "active", label: "Active" },
  { value: "lent", label: "Lending history" },
  { value: "borrowed", label: "Borrowing history" },
] as const;

export default async function LoansPage({ searchParams }: PageProps<"/loans">) {
  await auth.protect();
  const { view } = await searchParams;
  const current = VIEWS.find((v) => v.value === view)?.value ?? "active";

  return (
    <>
      <PageHeader
        title="Loans"
        description="Tools you're lending and borrowing."
      />
      <nav aria-label="Loan views" className="mb-6 -mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-2 px-1">
          {VIEWS.map(({ value, label }) => (
            <li key={value}>
              <Link
                href={value === "active" ? "/loans" : `/loans?view=${value}`}
                aria-current={current === value ? "page" : undefined}
                className={cn(
                  "block rounded-full border px-3 py-1.5 text-sm whitespace-nowrap focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  current === value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {current === "active" ? (
        <ActiveLoans />
      ) : (
        <LoanHistory role={current === "lent" ? "lender" : "borrower"} />
      )}
    </>
  );
}
