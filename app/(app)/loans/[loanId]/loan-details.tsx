"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  canBorrowerCancel,
  isOutstanding,
  loanPhase,
} from "@/convex/lib/loanRules";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { LoanPhaseBadge } from "@/components/loans/loan-phase-badge";
import { PageHeader } from "@/components/page-header";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatDateRange, formatTimestamp } from "@/lib/format";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/tool-labels";
import { useToday } from "@/lib/use-today";

export function LoanDetails({ loanId }: { loanId: string }) {
  return (
    <ErrorBoundary
      fallback={() => (
        <StateMessage
          tone="error"
          title="Loan not found."
          description="It doesn't exist, or you aren't the lender or borrower."
          action={
            <Button asChild variant="outline">
              <Link href="/loans">Back to loans</Link>
            </Button>
          }
        />
      )}
    >
      {/* The route segment is untrusted text; Convex validates it as an ID. */}
      <Details loanId={loanId as Id<"loans">} />
    </ErrorBoundary>
  );
}

function Details({ loanId }: { loanId: Id<"loans"> }) {
  const loan = useQuery(api.loans.get, { loanId });
  const markReturned = useMutation(api.loans.markReturned);
  const cancelRequest = useMutation(api.requests.cancel);
  const today = useToday();

  if (loan === undefined) {
    return <Skeleton aria-label="Loading loan" className="h-80 w-full" />;
  }

  const timing = { ...loan, returnedAt: loan.returnedAt ?? undefined };
  const phase = loanPhase(timing, today);
  const isLender = loan.role === "lender";
  const otherParty = isLender ? "Borrower" : "Lender";

  return (
    <>
      <PageHeader
        title={loan.tool.name}
        description={formatDateRange(loan.startDate, loan.dueDate)}
        actions={<LoanPhaseBadge phase={phase} />}
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="loan-heading"
          className="rounded-lg border p-5"
        >
          <h2 id="loan-heading" className="font-medium">
            Loan
          </h2>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted-foreground">You are the</dt>
            <dd>{isLender ? "Lender" : "Borrower"}</dd>
            <dt className="text-muted-foreground">First day</dt>
            <dd>{formatDate(loan.startDate)}</dd>
            <dt className="text-muted-foreground">Due back</dt>
            <dd>{formatDate(loan.dueDate)}</dd>
            {loan.returnedAt !== null && (
              <>
                <dt className="text-muted-foreground">Returned</dt>
                <dd>{formatTimestamp(loan.returnedAt)}</dd>
              </>
            )}
            {loan.cancelledAt !== null && (
              <>
                <dt className="text-muted-foreground">Cancelled</dt>
                <dd>{formatTimestamp(loan.cancelledAt)}</dd>
              </>
            )}
            <dt className="text-muted-foreground">{otherParty}</dt>
            <dd>{loan.counterpartName}</dd>
            {loan.counterpartEmail && (
              <>
                <dt className="text-muted-foreground">Contact</dt>
                <dd className="break-all">
                  <a
                    className="underline"
                    href={`mailto:${loan.counterpartEmail}`}
                  >
                    {loan.counterpartEmail}
                  </a>
                </dd>
              </>
            )}
          </dl>
          {loan.requestMessage && (
            <blockquote className="mt-4 border-l-2 pl-3 text-sm break-words whitespace-pre-line">
              {loan.requestMessage}
            </blockquote>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {isLender && isOutstanding(loan.status) && (
              <ConfirmButton
                variant="default"
                label="Mark returned"
                title="Mark this tool as returned?"
                description="Confirm you have the tool back. This closes the loan and stops any reminders."
                cancelLabel="Not yet"
                confirmLabel="Mark returned"
                pendingLabel="Saving…"
                successMessage="Loan marked returned."
                onConfirm={() => markReturned({ loanId })}
              />
            )}
            {!isLender && canBorrowerCancel(timing, today) && (
              <ConfirmButton
                label="Cancel loan"
                title="Cancel this loan?"
                description={`The loan hasn't started yet. ${loan.counterpartName} will be told you no longer need the tool.`}
                cancelLabel="Keep loan"
                confirmLabel="Cancel loan"
                pendingLabel="Cancelling…"
                successMessage="Loan cancelled."
                onConfirm={() => cancelRequest({ requestId: loan.requestId })}
              />
            )}
          </div>
        </section>
        <section
          aria-labelledby="tool-heading"
          className="rounded-lg border p-5"
        >
          <h2 id="tool-heading" className="font-medium">
            Tool as agreed
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {CATEGORY_LABELS[loan.tool.category]} · Condition:{" "}
            {CONDITION_LABELS[loan.tool.condition]}
          </p>
          <p className="mt-3 text-sm break-words whitespace-pre-line">
            {loan.tool.description}
          </p>
        </section>
      </div>
    </>
  );
}
