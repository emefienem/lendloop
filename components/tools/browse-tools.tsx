"use client";

import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import type { ToolCategory } from "@/convex/lib/validators";
import { ErrorBoundary } from "@/components/error-boundary";
import { StateMessage } from "@/components/state-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CATEGORY_LABELS } from "@/lib/tool-labels";
import { ToolCard, TrustedLenderBadge } from "./tool-card";

const PAGE_SIZE = 12;

export function BrowseTools({ category }: { category?: ToolCategory }) {
  return (
    // Keyed by category so a failure in one filter resets when you switch.
    <ErrorBoundary
      key={category ?? "all"}
      fallback={(_error, reset) => (
        <StateMessage
          tone="error"
          title="We couldn't load tools."
          description="Check your connection and try again."
          action={
            <Button variant="outline" onClick={reset}>
              Try again
            </Button>
          }
        />
      )}
    >
      <ToolGrid category={category} />
    </ErrorBoundary>
  );
}

function ToolGrid({ category }: { category?: ToolCategory }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.tools.browse,
    category ? { category } : {},
    { initialNumItems: PAGE_SIZE },
  );

  if (status === "LoadingFirstPage") {
    return (
      <ul
        aria-busy="true"
        aria-label="Loading tools"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i}>
            <Skeleton className="h-44 w-full" />
          </li>
        ))}
      </ul>
    );
  }

  if (results.length === 0) {
    return (
      <StateMessage
        title={
          category
            ? `No ${CATEGORY_LABELS[category].toLowerCase()} tools listed yet.`
            : "No tools listed yet."
        }
        description="Check back soon, or list something of your own."
        action={
          <Button asChild variant="outline">
            <Link href="/listings/new">List a tool</Link>
          </Button>
        }
      />
    );
  }

  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {results.map((tool) => (
          <li key={tool._id}>
            <ToolCard
              tool={tool}
              footer={
                !tool.isOwn && (
                  <Button asChild size="sm">
                    <Link href={`/tools/${tool._id}`}>
                      Request to borrow
                      <span className="sr-only"> {tool.name}</span>
                    </Link>
                  </Button>
                )
              }
              badges={
                (tool.isOwn || tool.ownerIsTrusted) && (
                  <>
                    {tool.isOwn && <Badge>Your listing</Badge>}
                    {tool.ownerIsTrusted && <TrustedLenderBadge />}
                  </>
                )
              }
            />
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
