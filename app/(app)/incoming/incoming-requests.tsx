"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { ListError, RequestList } from "@/components/requests/request-list";
import { RequestSummary } from "@/components/requests/request-summary";
import { StateMessage } from "@/components/state-message";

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
            request.status === "pending" && (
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
            )
          }
        />
      )}
    />
  );
}
