import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { today } from "./lib/config";
import { daysBetween, type CalendarDate } from "./lib/dates";
import {
  overdueReminderKey,
  parseOverdueReminderKey,
  type RequestEventType,
} from "./lib/eventKeys";
import { signedHeaders } from "./lib/hmac";
import { sanitizeErrorMessage, sanitizeLabel } from "./lib/sanitize";
import { isOutstanding, isOverdue } from "./lib/loanRules";
import {
  composeNotification,
  composeOverdueReminder,
  recipientRoleFor,
  type NotificationContent,
} from "./lib/notifications";
import {
  afterFailure,
  CLAIM_LEASE_MS,
  classifyDispatchFailure,
  DISPATCH_LEASE_MS,
  DISPATCH_TIMEOUT_MS,
  MAX_ATTEMPTS,
  type DispatchError,
} from "./lib/retryPolicy";
import { automationEventType, calendarDate } from "./lib/validators";

// The automation outbox ledger (docs/ARCHITECTURE.md §6). Every state change
// here is a single transaction, so concurrent dispatchers, duplicate webhook
// deliveries and replayed callbacks cannot process one event twice.

/** Events leased per dispatcher run; a full batch schedules another run. */
const DISPATCH_BATCH = 20;
/** Expired leases recovered per run. */
const RECOVERY_BATCH = 50;

// ------------------------------------------------------------ dispatching

function applyFailure(
  event: Doc<"automationEvents">,
  error: DispatchError,
  now: number,
) {
  const decision = afterFailure(event.attempts, error.permanent, now);
  return {
    ...decision,
    leaseUntil: undefined,
    claimToken: undefined,
    lastErrorCode: error.code,
    updatedAt: now,
  };
}

/**
 * Leases due request events for delivery. First returns events whose lease
 * expired (a dispatch that never finished, or a claim n8n never completed)
 * to the retry schedule, counting the attempt as failed.
 */
export const leaseDueEvents = internalMutation({
  args: {},
  returns: v.array(
    v.object({
      eventId: v.id("automationEvents"),
      key: v.string(),
      type: automationEventType,
    }),
  ),
  handler: async (ctx) => {
    const now = Date.now();
    for (const status of ["dispatching", "claimed"] as const) {
      const expired = await ctx.db
        .query("automationEvents")
        .withIndex("by_status_lease", (q) =>
          q.eq("status", status).lt("leaseUntil", now),
        )
        .take(RECOVERY_BATCH);
      for (const event of expired) {
        await ctx.db.patch(
          "automationEvents",
          event._id,
          applyFailure(event, { code: "lease_expired", permanent: false }, now),
        );
      }
    }

    const due = await ctx.db
      .query("automationEvents")
      .withIndex("by_status_next", (q) =>
        q.eq("status", "pending").lte("nextAttemptAt", now),
      )
      .take(DISPATCH_BATCH);
    const leased = [];
    for (const event of due) {
      // Overdue reminders are pulled by their own workflow (Phase 11).
      if (!event.type.startsWith("request.")) continue;
      await ctx.db.patch("automationEvents", event._id, {
        status: "dispatching",
        attempts: event.attempts + 1,
        leaseUntil: now + DISPATCH_LEASE_MS,
        updatedAt: now,
      });
      leased.push({ eventId: event._id, key: event.key, type: event.type });
    }
    return leased;
  },
});

/** Records a failed webhook POST. Ignored if n8n already claimed the event. */
export const recordDispatchFailure = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    code: v.string(),
    permanent: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { eventId, code, permanent }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (event === null || event.status !== "dispatching") return null;
    const now = Date.now();
    await ctx.db.patch(
      "automationEvents",
      eventId,
      applyFailure(event, { code, permanent }, now),
    );
    return null;
  },
});

/**
 * Posts due events to the n8n request-notification webhook. The body holds
 * only the event key and type; n8n claims the event to get the content. A
 * 2xx means n8n accepted the event; the event stays leased until n8n claims
 * it, and returns to the retry schedule if it never does.
 */
export const dispatch = internalAction({
  args: {},
  returns: v.object({ sent: v.number(), failed: v.number() }),
  handler: async (ctx) => {
    const url = env.N8N_REQUEST_WEBHOOK_URL;
    const secret = env.N8N_OUTBOUND_SECRET;
    const events = await ctx.runMutation(
      internal.automation.leaseDueEvents,
      {},
    );
    let sent = 0;
    let failed = 0;
    for (const event of events) {
      const body = JSON.stringify({
        key: event.key,
        type: event.type,
        sentAt: Date.now(),
      });
      let error: DispatchError | null = null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(await signedHeaders(secret, body)),
          },
          body,
          signal: controller.signal,
        });
        if (!response.ok) {
          error = classifyDispatchFailure({ status: response.status });
        }
      } catch {
        error = classifyDispatchFailure({
          network: controller.signal.aborted ? "timeout" : "unreachable",
        });
      } finally {
        clearTimeout(timer);
      }
      if (error === null) {
        sent += 1;
      } else {
        failed += 1;
        console.warn(
          `[automation] dispatch ${event.key} failed: ${error.code}`,
        );
        await ctx.runMutation(internal.automation.recordDispatchFailure, {
          eventId: event.eventId,
          ...error,
        });
      }
    }
    if (events.length === DISPATCH_BATCH) {
      await ctx.scheduler.runAfter(0, internal.automation.dispatch, {});
    }
    return { sent, failed };
  },
});

// ------------------------------------------------------------------ claims

const notificationValidator = v.object({
  channel: v.literal("mock"),
  recipient: v.object({
    name: v.string(),
    email: v.union(v.string(), v.null()),
  }),
  subject: v.string(),
  text: v.string(),
});

const claimRejection = v.union(
  v.literal("not_found"),
  v.literal("type_mismatch"),
  v.literal("in_progress"),
  v.literal("already_completed"),
  v.literal("cancelled"),
  v.literal("failed"),
  v.literal("no_longer_applicable"),
);

type BuiltNotification = NotificationContent & {
  recipientId: Id<"users">;
  recipientName: string;
  recipientEmail: string | null;
};

/**
 * Rechecks that a request event still applies and builds its content from
 * current data. Returns null when the request has moved on (for example an
 * approval notice for a loan that was then cancelled).
 */
async function buildRequestNotification(
  ctx: Pick<MutationCtx, "db">,
  event: Doc<"automationEvents">,
): Promise<BuiltNotification | null> {
  if (event.requestId === undefined) return null;
  const type = event.type as RequestEventType;
  const request = await ctx.db.get("borrowRequests", event.requestId);
  if (request === null) return null;

  const expectedStatus = {
    "request.created": "pending",
    "request.approved": "approved",
    "request.declined": "declined",
    "request.cancelled": "cancelled",
  } as const;
  if (request.status !== expectedStatus[type]) return null;
  if (type === "request.approved") {
    const loan = await ctx.db
      .query("loans")
      .withIndex("by_request", (q) => q.eq("requestId", request._id))
      .unique();
    if (loan === null || !isOutstanding(loan.status)) return null;
  }

  const [tool, owner, borrower] = await Promise.all([
    ctx.db.get("tools", request.toolId),
    ctx.db.get("users", request.ownerId),
    ctx.db.get("users", request.borrowerId),
  ]);
  if (owner === null || borrower === null) return null;

  const content = composeNotification(type, {
    toolName: tool?.name ?? "tool",
    startDate: request.startDate,
    endDate: request.endDate,
    borrowerName: borrower.name,
    ownerName: owner.name,
    ...(request.decisionReason !== undefined && {
      decisionReason: request.decisionReason,
    }),
  });
  const recipient = recipientRoleFor(type) === "owner" ? owner : borrower;
  return {
    ...content,
    recipientId: recipient._id,
    recipientName: recipient.name,
    recipientEmail: recipient.email ?? null,
  };
}

/**
 * Rechecks an overdue reminder and builds its content. Applies only to
 * today's key (in APP_TIMEZONE) for a loan that is still unreturned and
 * overdue; anything else (a returned loan, yesterday's key) returns null.
 */
async function buildReminderNotification(
  ctx: Pick<MutationCtx, "db">,
  key: string,
  todayDate: CalendarDate,
): Promise<(BuiltNotification & { loanId: Id<"loans"> }) | null> {
  const parsed = parseOverdueReminderKey(key);
  if (parsed === null || parsed.reminderDate !== todayDate) return null;
  const loanId = ctx.db.normalizeId("loans", parsed.loanId);
  if (loanId === null) return null;
  const loan = await ctx.db.get("loans", loanId);
  if (loan === null || !isOverdue(loan, todayDate)) return null;

  const [borrower, lender] = await Promise.all([
    ctx.db.get("users", loan.borrowerId),
    ctx.db.get("users", loan.lenderId),
  ]);
  if (borrower === null || lender === null) return null;
  const content = composeOverdueReminder({
    toolName: loan.toolSnapshot.name,
    dueDate: loan.dueDate,
    daysOverdue: daysBetween(loan.dueDate, todayDate),
    lenderName: lender.name,
  });
  return {
    ...content,
    loanId,
    recipientId: borrower._id,
    recipientName: borrower.name,
    recipientEmail: borrower.email ?? null,
  };
}

async function buildNotification(
  ctx: Pick<MutationCtx, "db">,
  event: Doc<"automationEvents">,
): Promise<BuiltNotification | null> {
  return event.type === "loan.overdue_reminder"
    ? await buildReminderNotification(ctx, event.key, today())
    : await buildRequestNotification(ctx, event);
}

/**
 * First claim of today's reminder for a loan: creates the event already
 * claimed (attempt 1), so the reminder ledger lives in Convex rather than in
 * n8n's execution history. Earlier days' undelivered reminders for the same
 * loan are retired: only today's reminder is ever sent.
 */
async function createReminderClaim(
  ctx: Pick<MutationCtx, "db">,
  key: string,
  executionId: string,
) {
  const reminder = await buildReminderNotification(ctx, key, today());
  if (reminder === null) {
    return { claimed: false as const, reason: "no_longer_applicable" as const };
  }
  const now = Date.now();
  const older = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", reminder.loanId))
    .take(500);
  for (const event of older) {
    if (
      event.type === "loan.overdue_reminder" &&
      ["pending", "dispatching", "claimed"].includes(event.status)
    ) {
      await ctx.db.patch("automationEvents", event._id, {
        status: "cancelled",
        leaseUntil: undefined,
        claimToken: undefined,
        lastErrorCode: "superseded_by_newer_reminder",
        updatedAt: now,
      });
    }
  }
  const claimToken = crypto.randomUUID();
  await ctx.db.insert("automationEvents", {
    key,
    type: "loan.overdue_reminder",
    loanId: reminder.loanId,
    status: "claimed",
    attempts: 1,
    createdAt: now,
    updatedAt: now,
    nextAttemptAt: now,
    claimToken,
    leaseUntil: now + CLAIM_LEASE_MS,
    executionId,
  });
  return {
    claimed: true as const,
    claimToken,
    notification: {
      channel: "mock" as const,
      recipient: {
        name: reminder.recipientName,
        email: reminder.recipientEmail,
      },
      subject: reminder.subject,
      text: reminder.text,
    },
  };
}

/**
 * n8n claims an event before sending. Accepted from pending, dispatching (n8n
 * can call back before the dispatcher finishes) or claimed with an expired
 * lease. Each claim issues a new token, so a worker whose lease expired can
 * never complete the event. Duplicate deliveries and replays of a claim
 * request get `claimed: false` and must not send anything.
 */
export const claimEvent = internalMutation({
  args: {
    key: v.string(),
    type: automationEventType,
    executionId: v.string(),
  },
  returns: v.union(
    v.object({
      claimed: v.literal(true),
      claimToken: v.string(),
      notification: notificationValidator,
    }),
    v.object({ claimed: v.literal(false), reason: claimRejection }),
  ),
  handler: async (ctx, { key, type, executionId }) => {
    const event = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique();
    if (event === null) {
      return type === "loan.overdue_reminder"
        ? await createReminderClaim(ctx, key, executionId)
        : { claimed: false as const, reason: "not_found" as const };
    }
    if (event.type !== type) {
      return { claimed: false as const, reason: "type_mismatch" as const };
    }
    const now = Date.now();
    switch (event.status) {
      case "completed":
        return {
          claimed: false as const,
          reason: "already_completed" as const,
        };
      case "cancelled":
        return { claimed: false as const, reason: "cancelled" as const };
      case "failed":
        return { claimed: false as const, reason: "failed" as const };
      case "claimed":
        if ((event.leaseUntil ?? 0) > now) {
          return { claimed: false as const, reason: "in_progress" as const };
        }
        break;
      case "pending":
      case "dispatching":
        break;
    }

    // Every delivery attempt counts toward the limit. A claim straight after
    // a dispatch was counted when the dispatcher leased the event; a claim
    // from pending or from an expired claim (n8n triggered without a new
    // dispatch, e.g. by a duplicate webhook) is a new attempt. Without this,
    // claim -> failed result -> claim cycles could retry forever.
    const attempts =
      event.status === "dispatching" ? event.attempts : event.attempts + 1;
    if (attempts > MAX_ATTEMPTS) {
      await ctx.db.patch("automationEvents", event._id, {
        status: "failed",
        leaseUntil: undefined,
        claimToken: undefined,
        lastErrorCode: "attempt_limit_reached",
        updatedAt: now,
      });
      return { claimed: false as const, reason: "failed" as const };
    }

    const notification = await buildNotification(ctx, event);
    if (notification === null) {
      await ctx.db.patch("automationEvents", event._id, {
        status: "cancelled",
        leaseUntil: undefined,
        claimToken: undefined,
        lastErrorCode: "no_longer_applicable",
        updatedAt: now,
      });
      return {
        claimed: false as const,
        reason: "no_longer_applicable" as const,
      };
    }

    const claimToken = crypto.randomUUID();
    await ctx.db.patch("automationEvents", event._id, {
      status: "claimed",
      attempts,
      claimToken,
      leaseUntil: now + CLAIM_LEASE_MS,
      executionId,
      updatedAt: now,
    });
    return {
      claimed: true as const,
      claimToken,
      notification: {
        channel: "mock" as const,
        recipient: {
          name: notification.recipientName,
          email: notification.recipientEmail,
        },
        subject: notification.subject,
        text: notification.text,
      },
    };
  },
});

// ----------------------------------------------------------------- results

const resultRejection = v.union(
  v.literal("not_found"),
  v.literal("type_mismatch"),
  v.literal("not_claimed"),
  v.literal("stale_claim"),
  v.literal("lease_expired"),
  v.literal("no_longer_applicable"),
);

/**
 * n8n reports the outcome of a claimed event. Only the holder of the current
 * claim token, within its lease, can change the event; anything else (a
 * replay, a worker whose lease expired, an event cancelled meanwhile) is
 * rejected without changes. For the mock channel, "sent" records the
 * notification in mockNotifications (one row per event key) and completes
 * the event in the same transaction.
 */
export const recordResult = internalMutation({
  args: {
    key: v.string(),
    type: automationEventType,
    claimToken: v.string(),
    executionId: v.string(),
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    errorCode: v.optional(v.string()),
    retryable: v.optional(v.boolean()),
  },
  returns: v.union(
    v.object({ recorded: v.literal(true), status: v.string() }),
    v.object({ recorded: v.literal(false), reason: resultRejection }),
  ),
  handler: async (ctx, args) => {
    const event = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();
    if (event === null)
      return { recorded: false as const, reason: "not_found" as const };
    if (event.type !== args.type) {
      return { recorded: false as const, reason: "type_mismatch" as const };
    }
    if (event.status !== "claimed") {
      return { recorded: false as const, reason: "not_claimed" as const };
    }
    if (event.claimToken !== args.claimToken) {
      return { recorded: false as const, reason: "stale_claim" as const };
    }
    const now = Date.now();
    if ((event.leaseUntil ?? 0) <= now) {
      return { recorded: false as const, reason: "lease_expired" as const };
    }

    if (args.outcome === "failed") {
      const error = {
        code: (args.errorCode ?? "send_failed").slice(0, 64),
        permanent: args.retryable === false,
      };
      const update = applyFailure(event, error, now);
      await ctx.db.patch("automationEvents", event._id, {
        ...update,
        executionId: args.executionId,
      });
      return { recorded: true as const, status: update.status };
    }

    // Recheck at send time: the request may have changed since the claim.
    const notification = await buildNotification(ctx, event);
    if (notification === null) {
      await ctx.db.patch("automationEvents", event._id, {
        status: "cancelled",
        leaseUntil: undefined,
        claimToken: undefined,
        lastErrorCode: "no_longer_applicable",
        updatedAt: now,
      });
      return {
        recorded: false as const,
        reason: "no_longer_applicable" as const,
      };
    }
    const existing = await ctx.db
      .query("mockNotifications")
      .withIndex("by_event_key", (q) => q.eq("eventKey", event.key))
      .unique();
    if (existing === null) {
      await ctx.db.insert("mockNotifications", {
        eventKey: event.key,
        type: event.type,
        recipientId: notification.recipientId,
        subject: notification.subject,
        body: notification.text,
        createdAt: now,
      });
    }
    await ctx.db.patch("automationEvents", event._id, {
      status: "completed",
      completedAt: now,
      executionId: args.executionId,
      leaseUntil: undefined,
      claimToken: undefined,
      lastErrorCode: undefined,
      updatedAt: now,
    });
    return { recorded: true as const, status: "completed" };
  },
});

// --------------------------------------------------------------- reminders

/** Overdue loans considered per reminder run. */
const REMINDER_BATCH = 200;

/**
 * Today's overdue reminders for n8n to claim, one key per loan for this
 * date. Loans are selected with isOverdue on the dates, not by the stored
 * status, so the result does not depend on the hourly projection having
 * run. Loans whose reminder for today is already finished are left out; the
 * claim enforces idempotency regardless.
 */
export const listDueReminders = internalQuery({
  args: { today: calendarDate },
  returns: v.object({
    reminderDate: calendarDate,
    reminders: v.array(
      v.object({ key: v.string(), type: v.literal("loan.overdue_reminder") }),
    ),
  }),
  handler: async (ctx, { today: todayDate }) => {
    const [projected, notYetProjected] = await Promise.all([
      ctx.db
        .query("loans")
        .withIndex("by_status_due", (q) => q.eq("status", "overdue"))
        .take(REMINDER_BATCH),
      ctx.db
        .query("loans")
        .withIndex("by_status_due", (q) =>
          q.eq("status", "active").lt("dueDate", todayDate),
        )
        .take(REMINDER_BATCH),
    ]);
    const reminders = [];
    for (const loan of [...projected, ...notYetProjected]) {
      if (!isOverdue(loan, todayDate)) continue;
      const key = overdueReminderKey(loan._id, todayDate);
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("key", key))
        .unique();
      if (
        existing !== null &&
        ["completed", "cancelled", "failed"].includes(existing.status)
      ) {
        continue;
      }
      reminders.push({ key, type: "loan.overdue_reminder" as const });
      if (reminders.length === REMINDER_BATCH) break;
    }
    return { reminderDate: todayDate, reminders };
  },
});

// ------------------------------------------------------------ error reports

/**
 * Records a failed n8n execution reported by lendloop-error-handler. One row
 * per execution: a repeated report (n8n retrying the error workflow) is
 * acknowledged without a second row. Text is sanitised before storage.
 */
export const recordWorkflowError = internalMutation({
  args: {
    workflow: v.string(),
    executionId: v.string(),
    errorCode: v.string(),
    node: v.optional(v.string()),
    mode: v.optional(v.string()),
    message: v.optional(v.string()),
    retryOf: v.optional(v.string()),
    eventKey: v.optional(v.string()),
  },
  returns: v.object({ recorded: v.boolean() }),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("workflowErrors")
      .withIndex("by_execution", (q) => q.eq("executionId", args.executionId))
      .first();
    if (existing !== null) return { recorded: false };
    await ctx.db.insert("workflowErrors", {
      workflow: sanitizeLabel(args.workflow),
      executionId: args.executionId,
      errorCode: args.errorCode,
      ...(args.node !== undefined && { node: sanitizeLabel(args.node) }),
      ...(args.mode !== undefined && { mode: sanitizeLabel(args.mode, 32) }),
      ...(args.message !== undefined && {
        message: sanitizeErrorMessage(args.message),
      }),
      ...(args.retryOf !== undefined && { retryOf: args.retryOf }),
      ...(args.eventKey !== undefined && { eventKey: args.eventKey }),
      createdAt: Date.now(),
    });
    console.warn(
      `[automation] n8n execution ${args.executionId} failed in ${sanitizeLabel(args.workflow)}: ${args.errorCode}`,
    );
    return { recorded: true };
  },
});
