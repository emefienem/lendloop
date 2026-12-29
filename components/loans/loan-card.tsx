"use client";

import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import type { api } from "@/convex/_generated/api";
import { loanPhase } from "@/convex/lib/loanRules";
import { Badge } from "@/components/ui/badge";
import { formatDateRange } from "@/lib/format";
import { CATEGORY_LABELS } from "@/lib/tool-labels";
import { LoanPhaseBadge } from "./loan-phase-badge";

export type LoanSummary = FunctionReturnType<typeof api.loans.active>[number];

export function LoanCard({
  loan,
  today,
}: {
  loan: LoanSummary;
  today: string;
}) {
  const phase = loanPhase(
    { ...loan, returnedAt: loan.returnedAt ?? undefined },
    today,
  );
  return (
    <article className="flex flex-col gap-2 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium break-words">
            <Link
              href={`/loans/${loan._id}`}
              className="rounded-sm hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              {loan.tool.name}
            </Link>
          </h3>
          <p className="text-sm text-muted-foreground">
            {formatDateRange(loan.startDate, loan.dueDate)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">
            {CATEGORY_LABELS[loan.tool.category]}
          </Badge>
          <LoanPhaseBadge phase={phase} />
        </div>
      </div>
      <p className="text-sm">
        {loan.role === "lender" ? "Lent to " : "Borrowed from "}
        <span className="font-medium">{loan.counterpartName}</span>
      </p>
    </article>
  );
}
