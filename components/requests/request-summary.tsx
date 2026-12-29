import type { ReactNode } from "react";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABELS } from "@/lib/tool-labels";
import { formatDateRange, formatTimestamp } from "@/lib/format";
import { RequestStatusBadge } from "./request-status-badge";

type RequestView = FunctionReturnType<typeof api.requests.mine>["page"][number];

const DECISION_NOTES: Record<
  NonNullable<RequestView["decisionReason"]>,
  string
> = {
  owner_decision: "Declined by the owner",
  superseded: "Declined: the owner approved overlapping dates",
  tool_removed: "Declined: the listing was removed",
  borrower_cancelled: "Cancelled by the borrower",
};

/** One request as a card. Text is user-generated and rendered as plain text. */
export function RequestSummary({
  request,
  heading,
  meta,
  actions,
}: {
  request: RequestView;
  heading?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <article className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium break-words">
            {heading ?? request.tool.name}
          </h3>
          <p className="text-sm text-muted-foreground">
            {formatDateRange(request.startDate, request.endDate)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">
            {CATEGORY_LABELS[request.tool.category]}
          </Badge>
          <RequestStatusBadge status={request.status} />
        </div>
      </div>
      {meta}
      {request.message && (
        <blockquote className="border-l-2 pl-3 text-sm break-words whitespace-pre-line">
          {request.message}
        </blockquote>
      )}
      <p className="text-xs text-muted-foreground">
        Requested {formatTimestamp(request.createdAt)}
        {request.decisionReason && request.decidedAt !== null && (
          <>
            {" "}
            · {DECISION_NOTES[request.decisionReason]}{" "}
            {formatTimestamp(request.decidedAt)}
          </>
        )}
      </p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </article>
  );
}
