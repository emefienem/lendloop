"use client";

import { usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ErrorBoundary } from "@/components/error-boundary";
import { RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { formatTimestamp } from "@/lib/format";
import { AdminError } from "./admin-shell";

export function AdminActivity() {
  return (
    <ErrorBoundary
      fallback={(_e, reset) => <AdminError reset={reset} what="activity" />}
    >
      <Entries />
    </ErrorBoundary>
  );
}

function Entries() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listAudit,
    {},
    { initialNumItems: 40 },
  );
  return (
    <RequestList
      status={status}
      results={results}
      loadMore={loadMore}
      empty={<StateMessage title="No activity yet." />}
      renderItem={(entry) => (
        <article className="flex flex-col gap-1 rounded-lg border px-4 py-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="font-mono text-xs">{entry.action}</p>
            <time
              className="text-xs text-muted-foreground"
              dateTime={new Date(entry.createdAt).toISOString()}
            >
              {formatTimestamp(entry.createdAt)}
            </time>
          </div>
          <p>
            {entry.actorName} · {entry.targetType}{" "}
            <span className="font-mono text-xs text-muted-foreground break-all">
              {entry.targetId}
            </span>
          </p>
          {entry.metadata && (
            <p className="font-mono text-xs break-all text-muted-foreground">
              {Object.entries(entry.metadata)
                .map(([key, value]) => `${key}=${String(value)}`)
                .join(" ")}
            </p>
          )}
        </article>
      )}
    />
  );
}
