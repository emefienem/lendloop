"use client";

import type { ReactNode } from "react";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

/** Shared loading / empty / load-more frame for paginated request lists. */
export function RequestList<T extends { _id: string }>({
  status,
  results,
  loadMore,
  empty,
  renderItem,
}: {
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";
  results: T[];
  loadMore: (n: number) => void;
  empty: ReactNode;
  renderItem: (item: T) => ReactNode;
}) {
  if (status === "LoadingFirstPage") {
    return (
      <ul
        aria-busy="true"
        aria-label="Loading requests"
        className="flex flex-col gap-3"
      >
        {Array.from({ length: 3 }, (_, i) => (
          <li key={i}>
            <Skeleton className="h-32 w-full" />
          </li>
        ))}
      </ul>
    );
  }
  if (results.length === 0) return <>{empty}</>;
  return (
    <>
      <ul className="flex flex-col gap-3">
        {results.map((item) => (
          <li key={item._id}>{renderItem(item)}</li>
        ))}
      </ul>
      {status !== "Exhausted" && (
        <div className="mt-6 flex justify-center">
          <Button
            variant="outline"
            onClick={() => loadMore(20)}
            disabled={status === "LoadingMore"}
          >
            {status === "LoadingMore" ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </>
  );
}

export function ListError({
  reset,
  what,
}: {
  reset: () => void;
  what: string;
}) {
  return (
    <StateMessage
      tone="error"
      title={`We couldn't load ${what}.`}
      action={
        <Button variant="outline" onClick={reset}>
          Try again
        </Button>
      }
    />
  );
}
