"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "@/components/confirm-button";
import { Button } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/error-boundary";
import { ListError, RequestList } from "@/components/requests/request-list";
import { RequestSummary } from "@/components/requests/request-summary";
import { StateMessage } from "@/components/state-message";

type IncomingRequest = FunctionReturnType<
  typeof api.requests.incoming
>["page"][number];

export function IncomingRequests({ showAll }: { showAll: boolean }) {
  return (
    <ErrorBoundary
      key={showAll ? "all" : "pending"}
      fallback={(_e, reset) => (
        <ListError reset={reset} what="incoming requests" />
      )}
    >
      <Requests showAll={showAll} />
    </ErrorBoundary>
  );
}

function Requests({ showAll }: { showAll: boolean }) {
  const approve = useMutation(api.requests.approve);
  const decline = useMutation(api.requests.decline);
  const { results, status, loadMore } = usePaginatedQuery(
    api.requests.incoming,
    showAll ? {} : { status: "pending" },
    { initialNumItems: 20 },
  );

  return (
    <RequestList
      status={status}
      results={results}
      loadMore={loadMore}
      empty={
        <StateMessage
          title={showAll ? "No requests yet." : "No pending requests."}
          description="When a neighbour asks to borrow one of your tools, it appears here."
        />
      }
      renderItem={(request) => (
        <RequestSummary
          request={request}
          meta={
            <p className="text-sm">
              Requested by{" "}
              <span className="font-medium">{request.borrowerName}</span>
              {request.clashesWithLoan && (
                <span className="text-destructive">
                  {" "}
                  · Overlaps an existing loan
                </span>
              )}
            </p>
          }
          actions={
            request.status === "pending" ? (
              <>
                <ConfirmButton
                  variant="default"
                  label="Approve"
                  srLabel={`${request.borrowerName}'s request for ${request.tool.name}`}
                  disabled={request.clashesWithLoan}
                  title="Approve this request?"
                  description={`${request.borrowerName} will borrow “${request.tool.name}” for these dates. Other pending requests for overlapping dates will be declined automatically.`}
                  cancelLabel="Go back"
                  confirmLabel="Approve request"
                  pendingLabel="Approving…"
                  successMessage="Request approved. The loan is set up."
                  onConfirm={() => approve({ requestId: request._id })}
                />
                <DeclineButton request={request} decline={decline} />
              </>
            ) : (
              request.loanId && (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/loans/${request.loanId}`}>View loan</Link>
                </Button>
              )
            )
          }
        />
      )}
    />
  );
}

function DeclineButton({
  request,
  decline,
}: {
  request: IncomingRequest;
  decline: (args: { requestId: IncomingRequest["_id"] }) => Promise<null>;
}) {
  return (
    <ConfirmButton
      label="Decline"
      srLabel={`${request.borrowerName}'s request for ${request.tool.name}`}
      title="Decline this request?"
      description={`${request.borrowerName} will be told their request for “${request.tool.name}” was declined.`}
      cancelLabel="Go back"
      confirmLabel="Decline request"
      pendingLabel="Declining…"
      successMessage="Request declined."
      onConfirm={() => decline({ requestId: request._id })}
    />
  );
}
