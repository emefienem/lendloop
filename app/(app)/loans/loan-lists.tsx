"use client";

import { usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ErrorBoundary } from "@/components/error-boundary";
import { LoanCard, type LoanSummary } from "@/components/loans/loan-card";
import { ListError, RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { Skeleton } from "@/components/ui/skeleton";
import { useToday } from "@/lib/use-today";

export function ActiveLoans() {
  return (
    <ErrorBoundary
      fallback={(_e, reset) => <ListError reset={reset} what="your loans" />}
    >
      <ActiveLoanSections />
    </ErrorBoundary>
  );
}

function ActiveLoanSections() {
  const loans = useQuery(api.loans.active, {});
  const today = useToday();

  if (loans === undefined) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading loans"
        className="flex flex-col gap-3"
      >
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <LoanSection
        title="Lending"
        loans={loans.filter((l) => l.role === "lender")}
        today={today}
        empty="You aren't lending anything right now."
      />
      <LoanSection
        title="Borrowing"
        loans={loans.filter((l) => l.role === "borrower")}
        today={today}
        empty="You aren't borrowing anything right now."
      />
    </div>
  );
}

function LoanSection({
  title,
  loans,
  today,
  empty,
}: {
  title: string;
  loans: LoanSummary[];
  today: string;
  empty: string;
}) {
  const headingId = `${title.toLowerCase()}-heading`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-3 text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {loans.length === 0 ? (
        <StateMessage title={empty} />
      ) : (
        <ul className="flex flex-col gap-3">
          {loans.map((loan) => (
            <li key={loan._id}>
              <LoanCard loan={loan} today={today} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function LoanHistory({ role }: { role: "lender" | "borrower" }) {
  return (
    <ErrorBoundary
      key={role}
      fallback={(_e, reset) => (
        <ListError reset={reset} what="your loan history" />
      )}
    >
      <History role={role} />
    </ErrorBoundary>
  );
}

function History({ role }: { role: "lender" | "borrower" }) {
  const today = useToday();
  const { results, status, loadMore } = usePaginatedQuery(
    api.loans.history,
    { role },
    { initialNumItems: 20 },
  );
  return (
    <RequestList
      status={status}
      results={results}
      loadMore={loadMore}
      empty={
        <StateMessage
          title={
            role === "lender"
              ? "You haven't lent anything yet."
              : "You haven't borrowed anything yet."
          }
        />
      }
      renderItem={(loan) => <LoanCard loan={loan} today={today} />}
    />
  );
}
