"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ErrorBoundary } from "@/components/error-boundary";
import { StateMessage } from "@/components/state-message";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CATEGORY_LABELS } from "@/lib/tool-labels";

export function PublicToolList() {
  return (
    <ErrorBoundary
      fallback={(_error, reset) => (
        <StateMessage
          tone="error"
          title="We couldn't load the tool list."
          description="Check your connection and try again."
          action={
            <Button variant="outline" onClick={reset}>
              Try again
            </Button>
          }
        />
      )}
    >
      <ToolList />
    </ErrorBoundary>
  );
}

function ToolList() {
  const tools = useQuery(api.tools.listPublic, {});

  if (tools === undefined) {
    return (
      <ul
        aria-busy="true"
        aria-label="Loading tools"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i}>
            <Skeleton className="h-16 w-full" />
          </li>
        ))}
      </ul>
    );
  }

  if (tools.length === 0) {
    return (
      <StateMessage
        title="No tools listed yet."
        description="Sign in and be the first to lend something to your neighbours."
      />
    );
  }

  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, index) => (
        // The public list carries no IDs by design, so the position is the key.
        <li
          key={index}
          className="flex items-center justify-between gap-3 rounded-lg border px-4 py-3"
        >
          <span className="truncate font-medium">{tool.name}</span>
          <Badge variant="secondary" className="shrink-0">
            {CATEGORY_LABELS[tool.category]}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
