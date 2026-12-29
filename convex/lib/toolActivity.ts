import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { ToolActivity } from "./toolRules";

/**
 * Whether a tool has pending requests or an outstanding (active or overdue)
 * loan. Reads at most one document per check through indexes.
 */
export async function getToolActivity(
  ctx: Pick<QueryCtx, "db">,
  toolId: Id<"tools">,
): Promise<ToolActivity> {
  const pending = await ctx.db
    .query("borrowRequests")
    .withIndex("by_tool_status", (q) =>
      q.eq("toolId", toolId).eq("status", "pending"),
    )
    .first();
  const active = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) =>
      q.eq("toolId", toolId).eq("status", "active"),
    )
    .first();
  const overdue =
    active === null
      ? await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) =>
            q.eq("toolId", toolId).eq("status", "overdue"),
          )
          .first()
      : null;
  return {
    hasPendingRequests: pending !== null,
    hasOutstandingLoan: active !== null || overdue !== null,
  };
}

/**
 * A tool's outstanding (active or overdue) loans. A tool has at most a few
 * at once (non-overlapping, within the booking horizon), so a small bound
 * is safe.
 */
export async function outstandingLoans(
  ctx: Pick<QueryCtx, "db">,
  toolId: Id<"tools">,
): Promise<Doc<"loans">[]> {
  const byStatus = (status: "active" | "overdue") =>
    ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", toolId).eq("status", status),
      )
      .take(OUTSTANDING_LOAN_LIMIT);
  const [active, overdue] = await Promise.all([
    byStatus("active"),
    byStatus("overdue"),
  ]);
  return [...active, ...overdue];
}

const OUTSTANDING_LOAN_LIMIT = 100;
