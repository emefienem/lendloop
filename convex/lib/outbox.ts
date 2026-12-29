import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env, type MutationCtx } from "../_generated/server";
import { requestEventKey, type RequestEventType } from "./eventKeys";

/**
 * Records a request notification in the outbox, in the same transaction as
 * the state change that causes it. A second call with the same request and
 * type returns the existing event instead of creating another. Delivery is
 * done later by the dispatcher (docs/ARCHITECTURE.md, section 6).
 */
export async function enqueueRequestEvent(
  ctx: Pick<MutationCtx, "db" | "scheduler">,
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
  const eventId = await ctx.db.insert("automationEvents", {
    key,
    type,
    requestId,
    status: "pending",
    attempts: 0,
    createdAt: now,
    updatedAt: now,
    nextAttemptAt: now,
  });
  // Deliver straight away rather than waiting for the minute cron. Runs
  // only if this transaction commits. Skipped when no webhook is configured
  // (as in unit tests); deployments must set it (convex.config.ts).
  if (env.N8N_REQUEST_WEBHOOK_URL) {
    await ctx.scheduler.runAfter(0, internal.automation.dispatch, {});
  }
  return eventId;
}

const UNDELIVERED = ["pending", "dispatching", "claimed"] as const;

/**
 * Cancels outbox events that have not been delivered yet, for example the
 * approval notice of a loan the borrower then cancelled. A worker holding a
 * claim on one of them will have its result rejected (the status is no longer
 * "claimed"). Completed events are left alone. Returns how many changed.
 */
export async function cancelUndeliveredEvents(
  ctx: Pick<MutationCtx, "db">,
  target:
    | { requestId: Id<"borrowRequests">; type?: RequestEventType }
    | { loanId: Id<"loans"> },
): Promise<number> {
  const events =
    "requestId" in target
      ? await ctx.db
          .query("automationEvents")
          .withIndex("by_request", (q) => q.eq("requestId", target.requestId))
          .take(EVENTS_PER_TARGET)
      : await ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", target.loanId))
          .take(EVENTS_PER_TARGET);

  const now = Date.now();
  let cancelled = 0;
  for (const event of events) {
    const typeMatches =
      !("type" in target) ||
      target.type === undefined ||
      event.type === target.type;
    if (
      typeMatches &&
      (UNDELIVERED as readonly string[]).includes(event.status)
    ) {
      await ctx.db.patch("automationEvents", event._id, {
        status: "cancelled",
        leaseUntil: undefined,
        claimToken: undefined,
        updatedAt: now,
      });
      cancelled += 1;
    }
  }
  return cancelled;
}

// A request has at most four event types; a loan one reminder per overdue day.
const EVENTS_PER_TARGET = 500;
