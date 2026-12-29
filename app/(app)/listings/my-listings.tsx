"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { archiveBlocker } from "@/convex/lib/toolRules";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { StateMessage } from "@/components/state-message";
import { ToolCard } from "@/components/tools/tool-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";

type MyTool = FunctionReturnType<typeof api.tools.mine>["page"][number];

const PAGE_SIZE = 12;

export function MyListings() {
  return (
    <ErrorBoundary
      fallback={(_error, reset) => (
        <StateMessage
          tone="error"
          title="We couldn't load your listings."
          action={
            <Button variant="outline" onClick={reset}>
              Try again
            </Button>
          }
        />
      )}
    >
      <ListingGrid />
    </ErrorBoundary>
  );
}

function ListingGrid() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.mine,
    {},
    { initialNumItems: PAGE_SIZE },
  );

  if (status === "LoadingFirstPage") {
    return (
      <ul
        aria-busy="true"
        aria-label="Loading your listings"
        className="grid gap-4 sm:grid-cols-2"
      >
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i}>
            <Skeleton className="h-56 w-full" />
          </li>
        ))}
      </ul>
    );
  }

  if (results.length === 0) {
    return (
      <StateMessage
        title="You haven't listed anything yet."
        description="Lend a drill, a tent or a stand mixer to someone nearby."
        action={
          <Button asChild>
            <Link href="/listings/new">List your first tool</Link>
          </Button>
        }
      />
    );
  }

  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2">
        {results.map((tool) => (
          <li key={tool._id}>
            <ListingCard tool={tool} />
          </li>
        ))}
      </ul>
      {status !== "Exhausted" && (
        <div className="mt-6 flex justify-center">
          <Button
            variant="outline"
            onClick={() => loadMore(PAGE_SIZE)}
            disabled={status === "LoadingMore"}
          >
            {status === "LoadingMore" ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </>
  );
}

function ListingCard({ tool }: { tool: MyTool }) {
  const setLending = useMutation(api.tools.setLending);
  const archive = useMutation(api.tools.archive);
  const [busy, setBusy] = useState(false);
  const removeBlockedBy = archiveBlocker(tool);

  async function toggleLending() {
    setBusy(true);
    try {
      await setLending({ toolId: tool._id, enabled: !tool.isLendingEnabled });
      toast.success(
        tool.isLendingEnabled ? "Listing paused." : "Listing is live again.",
      );
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolCard
      tool={tool}
      badges={
        <>
          <Badge variant={tool.isLendingEnabled ? "default" : "outline"}>
            {tool.isLendingEnabled ? "Listed" : "Paused"}
          </Badge>
          {tool.hasOutstandingLoan && <Badge variant="outline">On loan</Badge>}
          {tool.hasPendingRequests && (
            <Badge variant="outline">Pending requests</Badge>
          )}
        </>
      }
      footer={
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href={`/listings/${tool._id}/edit`}>
                Edit<span className="sr-only"> {tool.name}</span>
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void toggleLending()}
              disabled={busy}
            >
              {tool.isLendingEnabled ? "Pause" : "Resume"}
              <span className="sr-only"> {tool.name}</span>
            </Button>
            <ConfirmButton
              label="Delete"
              srLabel={tool.name}
              disabled={removeBlockedBy !== null}
              title="Delete this listing?"
              description={`“${tool.name}” will disappear from LendLoop. Past requests and loans keep their history. This can't be undone.`}
              cancelLabel="Keep listing"
              confirmLabel="Delete listing"
              pendingLabel="Deleting…"
              successMessage="Listing deleted."
              onConfirm={() => archive({ toolId: tool._id })}
            />
          </div>
          {removeBlockedBy && (
            <p className="text-xs text-muted-foreground">{removeBlockedBy}</p>
          )}
        </div>
      }
    />
  );
}
