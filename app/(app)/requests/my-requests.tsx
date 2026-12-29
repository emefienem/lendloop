"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { ListError, RequestList } from "@/components/requests/request-list";
import { RequestSummary } from "@/components/requests/request-summary";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export function MyRequests() {
  return (
    <ErrorBoundary
      fallback={(_e, reset) => <ListError reset={reset} what="your requests" />}
    >
      <Requests />
    </ErrorBoundary>
  );
}

function Requests() {
  const cancel = useMutation(api.requests.cancel);
  const { results, status, loadMore } = usePaginatedQuery(
    api.requests.mine,
    {},
    { initialNumItems: 20 },
  );

  return (
    <RequestList
      status={status}
      results={results}
      loadMore={loadMore}
      empty={
        <StateMessage
          title="You haven't requested anything yet."
          action={
            <Button asChild variant="outline">
              <Link href="/tools">Browse tools</Link>
            </Button>
          }
        />
      }
      renderItem={(request) => (
        <RequestSummary
          request={request}
          actions={
            request.status === "pending" && (
              <ConfirmButton
                label="Cancel request"
                srLabel={`for ${request.tool.name}`}
                title="Cancel this request?"
                description={`Your request for “${request.tool.name}” will be withdrawn and the owner told.`}
                cancelLabel="Keep request"
                confirmLabel="Cancel request"
                pendingLabel="Cancelling…"
                successMessage="Request cancelled."
                onConfirm={() => cancel({ requestId: request._id })}
              />
            )
          }
        />
      )}
    />
  );
}
