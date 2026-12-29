"use client";

import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { TrustedLenderBadge } from "@/components/tools/tool-card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/tool-labels";
import { AdminError } from "./admin-shell";

type AdminTool = FunctionReturnType<typeof api.admin.searchTools>[number];

export function AdminListings() {
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");

  useEffect(() => {
    const id = setTimeout(() => setTerm(text.trim()), 300);
    return () => clearTimeout(id);
  }, [text]);

  return (
    <>
      <div className="mb-6 flex max-w-md flex-col gap-2">
        <Label htmlFor="listing-search">Search listings by name</Label>
        <Input
          id="listing-search"
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. drill"
          maxLength={100}
          autoComplete="off"
        />
        <p className="text-xs text-muted-foreground">
          Includes paused, deleted and removed listings.
        </p>
      </div>
      <ErrorBoundary
        key={term}
        fallback={(_e, reset) => <AdminError reset={reset} what="listings" />}
      >
        {term ? <SearchResults term={term} /> : <AllListings />}
      </ErrorBoundary>
    </>
  );
}

function SearchResults({ term }: { term: string }) {
  const tools = useQuery(api.admin.searchTools, { text: term });
  if (tools === undefined)
    return <Skeleton aria-label="Searching" className="h-32 w-full" />;
  if (tools.length === 0)
    return <StateMessage title={`No listings match “${term}”.`} />;
  return (
    <ul className="flex flex-col gap-3" aria-label={`Results for ${term}`}>
      {tools.map((tool) => (
        <li key={tool._id}>
          <ListingRow tool={tool} />
        </li>
      ))}
    </ul>
  );
}

function AllListings() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listTools,
    {},
    { initialNumItems: 25 },
  );
  return (
    <RequestList
      status={status}
      results={results}
      loadMore={loadMore}
      empty={<StateMessage title="No listings yet." />}
      renderItem={(tool) => <ListingRow tool={tool} />}
    />
  );
}

function statusOf(tool: AdminTool): {
  label: string;
  variant: "default" | "outline" | "secondary" | "destructive";
} {
  if (tool.archivedReason === "admin_removed")
    return { label: "Removed by admin", variant: "destructive" };
  if (tool.archivedReason === "owner_deleted")
    return { label: "Deleted by owner", variant: "secondary" };
  return tool.isLendingEnabled
    ? { label: "Listed", variant: "default" }
    : { label: "Paused", variant: "outline" };
}

function ListingRow({ tool }: { tool: AdminTool }) {
  const removeTool = useMutation(api.admin.removeTool);
  const { label, variant } = statusOf(tool);
  const removable = tool.archivedAt === null;

  return (
    <article className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="font-medium break-words">{tool.name}</h2>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{CATEGORY_LABELS[tool.category]}</Badge>
          <Badge variant={variant}>{label}</Badge>
        </div>
      </div>
      <p className="text-muted-foreground">
        Owner: {tool.ownerName} · Condition: {CONDITION_LABELS[tool.condition]}
        {tool.hasOutstandingLoan && " · On loan"}
        {tool.hasPendingRequests && " · Pending requests"}
      </p>
      {tool.ownerIsTrusted && (
        <div>
          <TrustedLenderBadge />
        </div>
      )}
      <p className="line-clamp-3 break-words whitespace-pre-line">
        {tool.description}
      </p>
      {removable && (
        <div className="flex flex-col gap-1">
          <div>
            <ConfirmButton
              variant="destructive"
              label="Remove listing"
              srLabel={tool.name}
              disabled={tool.hasOutstandingLoan}
              title="Remove this listing?"
              description={`“${tool.name}” will be hidden from everyone. Its pending requests will be declined and the borrowers told. Loan history is kept.`}
              cancelLabel="Keep listing"
              confirmLabel="Remove listing"
              pendingLabel="Removing…"
              successMessage="Listing removed."
              onConfirm={() => removeTool({ toolId: tool._id })}
            />
          </div>
          {tool.hasOutstandingLoan && (
            <p className="text-xs text-muted-foreground">
              On loan: it can be removed once returned.
            </p>
          )}
        </div>
      )}
    </article>
  );
}
