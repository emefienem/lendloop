import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { requestEventKey, type RequestEventType } from "./eventKeys";

/**
 * Records a request notification in the outbox, in the same transaction as
 * the state change that causes it. A second call with the same request and
 * type returns the existing event instead of creating another. Delivery is
 * done later by the dispatcher (docs/ARCHITECTURE.md, section 6).
 */
export async function enqueueRequestEvent(
  ctx: Pick<MutationCtx, "db">,
  requestId: Id<"borrowRequests">,
  type: RequestEventType,
): Promise<Id<"automationEvents">> {
  const key = requestEventKey(requestId, type);
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  if (existing !== null) return existing._id;

  const now = Date.now();
  return await ctx.db.insert("automationEvents", {
    key,
    type,
    requestId,
    status: "pending",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    nextAttemptAt: now,
  });
}
