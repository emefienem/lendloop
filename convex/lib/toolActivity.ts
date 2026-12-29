import type { Id } from "../_generated/dataModel";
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
