"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { MAX_ATTEMPTS, MAX_MANUAL_RETRIES } from "@/convex/lib/retryPolicy";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { Badge } from "@/components/ui/badge";
import { formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AdminError } from "./admin-shell";

export type AutomationView =
  "failed" | "pending" | "claimed" | "errors" | "resolved";

const VIEWS: { value: AutomationView; label: string }[] = [
  { value: "failed", label: "Failed events" },
  { value: "pending", label: "Waiting" },
  { value: "claimed", label: "In n8n" },
  { value: "errors", label: "Workflow errors" },
  { value: "resolved", label: "Resolved errors" },
];

export function AdminAutomation({ view }: { view: AutomationView }) {
  return (
    <>
      <ErrorBoundary
        fallback={(_e, reset) => (
          <AdminError reset={reset} what="automation status" />
        )}
      >
        <Summary />
      </ErrorBoundary>
      <nav aria-label="Automation views" className="mb-4 -mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-2 px-1">
          {VIEWS.map(({ value, label }) => (
            <li key={value}>
              <Link
                href={
                  value === "failed"
                    ? "/admin/automation"
                    : `/admin/automation?view=${value}`
                }
                aria-current={value === view ? "page" : undefined}
                className={cn(
                  "block rounded-md px-2.5 py-1 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  value === view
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
      <ErrorBoundary
        key={view}
        fallback={(_e, reset) => (
          <AdminError reset={reset} what="automation records" />
        )}
      >
        {view === "errors" || view === "resolved" ? (
          <WorkflowErrors resolved={view === "resolved"} />
        ) : (
          <Events status={view} />
        )}
      </ErrorBoundary>
    </>
  );
}

function Summary() {
  const summary = useQuery(api.admin.automationSummary, {});
  const tiles = [
    { label: "Waiting", value: summary?.pending },
    { label: "Sending", value: summary?.dispatching },
    { label: "In n8n", value: summary?.claimed },
    { label: "Failed", value: summary?.failed, alert: true },
    {
      label: "Unresolved errors",
      value: summary?.unresolvedErrors,
      alert: true,
    },
  ];
  return (
    <dl className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
      {tiles.map(({ label, value, alert }) => (
        <div key={label} className="rounded-lg border px-3 py-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd
            className={cn(
              "text-xl font-semibold tabular-nums",
              alert && value !== undefined && value > 0 && "text-destructive",
            )}
          >
            {value === undefined ? "–" : value >= 1000 ? "1000+" : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Events({ status }: { status: "failed" | "pending" | "claimed" }) {
  const retry = useMutation(api.admin.retryEvent);
  const {
    results,
    status: pageStatus,
    loadMore,
  } = usePaginatedQuery(
    api.admin.listAutomationEvents,
    { status },
    { initialNumItems: 25 },
  );
  return (
    <>
      {status === "failed" && (
        <p className="mb-4 max-w-prose text-sm text-muted-foreground">
          These events used all {MAX_ATTEMPTS} automatic attempts. Retrying
          gives an event a fresh set of attempts; each event can be retried{" "}
          {MAX_MANUAL_RETRIES} times, and every retry is recorded in Activity.
        </p>
      )}
      <RequestList
        status={pageStatus}
        results={results}
        loadMore={loadMore}
        empty={<StateMessage title={`No ${status} events.`} />}
        renderItem={(event) => {
          const retriesLeft = MAX_MANUAL_RETRIES - event.manualRetries;
          return (
            <article className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="font-mono text-xs break-all">{event.key}</h2>
                <Badge
                  variant={status === "failed" ? "destructive" : "outline"}
                >
                  {event.type}
                </Badge>
              </div>
              <p className="text-muted-foreground">
                {event.attempts} {event.attempts === 1 ? "attempt" : "attempts"}
                {event.lastErrorCode && (
                  <>
                    {" "}
                    · last error{" "}
                    <span className="font-mono text-xs">
                      {event.lastErrorCode}
                    </span>
                  </>
                )}{" "}
                · updated {formatTimestamp(event.updatedAt)}
                {status === "pending" && (
                  <> · next try {formatTimestamp(event.nextAttemptAt)}</>
                )}
              </p>
              {status === "failed" && (
                <div className="flex flex-wrap items-center gap-3">
                  <ConfirmButton
                    label="Retry"
                    srLabel={event.key}
                    disabled={retriesLeft <= 0}
                    title="Retry this event?"
                    description={`It goes back on the schedule with ${MAX_ATTEMPTS} fresh attempts. n8n still refuses duplicates, so nobody is notified twice. ${retriesLeft - 1} manual ${retriesLeft - 1 === 1 ? "retry" : "retries"} will remain.`}
                    confirmLabel="Retry event"
                    pendingLabel="Retrying…"
                    successMessage="Event scheduled for delivery."
                    onConfirm={() => retry({ eventId: event._id })}
                  />
                  <span className="text-xs text-muted-foreground">
                    {retriesLeft > 0
                      ? `${retriesLeft} of ${MAX_MANUAL_RETRIES} manual retries left`
                      : "No manual retries left. Investigate the cause in n8n."}
                  </span>
                </div>
              )}
            </article>
          );
        }}
      />
    </>
  );
}

function WorkflowErrors({ resolved }: { resolved: boolean }) {
  const resolve = useMutation(api.admin.resolveWorkflowError);
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listWorkflowErrors,
    { resolved },
    { initialNumItems: 25 },
  );
  return (
    <>
      {!resolved && (
        <p className="mb-4 max-w-prose text-sm text-muted-foreground">
          Failed n8n executions reported by the error workflow. Messages are
          shortened and scrubbed of emails, tokens and signatures. Use the
          execution ID to open the full run in n8n.
        </p>
      )}
      <RequestList
        status={status}
        results={results}
        loadMore={loadMore}
        empty={
          <StateMessage
            title={resolved ? "No resolved errors." : "No unresolved errors."}
          />
        }
        renderItem={(error) => (
          <article className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-medium break-words">{error.workflow}</h2>
              <time
                className="text-xs text-muted-foreground"
                dateTime={new Date(error.createdAt).toISOString()}
              >
                {formatTimestamp(error.createdAt)}
              </time>
            </div>
            <p className="text-muted-foreground">
              Execution{" "}
              <span className="font-mono text-xs">{error.executionId}</span>
              {error.node && <> · node {error.node}</>}
              {error.mode && <> · {error.mode}</>}
              {error.retryOf && (
                <>
                  {" "}
                  · retry of{" "}
                  <span className="font-mono text-xs">{error.retryOf}</span>
                </>
              )}{" "}
              · <span className="font-mono text-xs">{error.errorCode}</span>
            </p>
            {error.message && (
              <p className="font-mono text-xs break-words">{error.message}</p>
            )}
            {error.eventKey && (
              <p className="font-mono text-xs break-all text-muted-foreground">
                {error.eventKey}
              </p>
            )}
            {resolved ? (
              <p className="text-xs text-muted-foreground">
                Resolved by {error.resolvedByName ?? "an administrator"}
                {error.resolvedAt !== null &&
                  ` on ${formatTimestamp(error.resolvedAt)}`}
              </p>
            ) : (
              <div>
                <ConfirmButton
                  label="Mark resolved"
                  srLabel={`execution ${error.executionId}`}
                  title="Mark this error resolved?"
                  description="Do this once you have dealt with the cause. It doesn't retry anything; retry the related event from Failed events if needed."
                  confirmLabel="Mark resolved"
                  pendingLabel="Saving…"
                  successMessage="Error marked resolved."
                  onConfirm={() => resolve({ errorId: error._id })}
                />
              </div>
            )}
          </article>
        )}
      />
    </>
  );
}
