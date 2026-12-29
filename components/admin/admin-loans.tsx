"use client";

import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import type { LoanStatus } from "@/convex/lib/validators";
import { ErrorBoundary } from "@/components/error-boundary";
import { RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { Badge } from "@/components/ui/badge";
import { formatDateRange, formatTimestamp } from "@/lib/format";
import { CATEGORY_LABELS } from "@/lib/tool-labels";
import { cn } from "@/lib/utils";
import { AdminError } from "./admin-shell";

const FILTERS: { value?: LoanStatus; label: string }[] = [
  { label: "All" },
  { value: "active", label: "Active" },
  { value: "overdue", label: "Overdue" },
  { value: "returned", label: "Returned" },
  { value: "cancelled", label: "Cancelled" },
];

export function AdminLoans({ status }: { status?: LoanStatus }) {
  return (
    <>
      <nav aria-label="Loan status" className="mb-4 -mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-2 px-1">
          {FILTERS.map(({ value, label }) => (
            <li key={label}>
              <Link
                href={value ? `/admin?status=${value}` : "/admin"}
                aria-current={value === status ? "page" : undefined}
                className={cn(
                  "block rounded-md px-2.5 py-1 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  value === status
                    ? "bg-secondary font-medium"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="mb-4 text-xs text-muted-foreground">
        &ldquo;Overdue&rdquo; here is the stored status, updated hourly. Loan
        pages derive it from the due date.
      </p>
      <ErrorBoundary
        key={status ?? "all"}
        fallback={(_e, reset) => <AdminError reset={reset} what="loans" />}
      >
        <LoanRows status={status} />
      </ErrorBoundary>
    </>
  );
}

function LoanRows({ status }: { status?: LoanStatus }) {
  const {
    results,
    status: pageStatus,
    loadMore,
  } = usePaginatedQuery(api.admin.listLoans, status ? { status } : {}, {
    initialNumItems: 25,
  });
  return (
    <RequestList
      status={pageStatus}
      results={results}
      loadMore={loadMore}
      empty={<StateMessage title="No loans match." />}
      renderItem={(loan) => (
        <article className="flex flex-col gap-1 rounded-lg border p-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h3 className="font-medium break-words">{loan.toolName}</h3>
            <div className="flex gap-2">
              <Badge variant="secondary">
                {CATEGORY_LABELS[loan.toolCategory]}
              </Badge>
              <Badge
                variant={loan.status === "overdue" ? "destructive" : "outline"}
              >
                {loan.status}
              </Badge>
            </div>
          </div>
          <p className="text-muted-foreground">
            {formatDateRange(loan.startDate, loan.dueDate)}
          </p>
          <p>
            {loan.lenderName} → {loan.borrowerName}
          </p>
          <p className="text-xs text-muted-foreground">
            Created {formatTimestamp(loan.createdAt)}
            {loan.returnedAt !== null && (
              <> · Returned {formatTimestamp(loan.returnedAt)}</>
            )}
          </p>
        </article>
      )}
    />
  );
}
