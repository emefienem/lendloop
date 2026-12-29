import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx } from "./_generated/server";
import { today } from "./lib/config";
import { addDays } from "./lib/dates";
import { requestEventKey } from "./lib/eventKeys";
import { MAX_ATTEMPTS } from "./lib/retryPolicy";

// Development-only demo data, for exercising overdue reminders end to end
// without back-dating real accounts. Internal functions (CLI only), and they
// refuse to run anywhere but a local deployment:
//
//   npx convex run devTools:seedOverdueLoan '{"daysOverdue":3}'
//   npx convex run devTools:seedFailedEvent
//   npx convex run devTools:clearDemoData
//
// Everything created is labelled as demo data: the users have
// non-routable @example.invalid emails and the listing is paused, so it
// never appears in the public list or Browse.

const DEMO_ISSUER = "lendloop-demo";
const DEMO_USERS = {
  lender: { subject: "demo_lender", name: "Demo Lender" },
  borrower: { subject: "demo_borrower", name: "Demo Borrower" },
} as const;
const DEMO_TOOL_NAME = "Demo ladder (dev data)";

function assertLocalDeployment(): void {
  const url = env.CONVEX_CLOUD_URL;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(url)) {
    throw new Error("devTools only runs on a local deployment");
  }
}

async function demoUser(
  ctx: Pick<MutationCtx, "db">,
  which: keyof typeof DEMO_USERS,
): Promise<Id<"users">> {
  const { subject, name } = DEMO_USERS[which];
  const tokenIdentifier = `${DEMO_ISSUER}|${subject}`;
  const existing = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
    .unique();
  if (existing !== null) return existing._id;
  const now = Date.now();
  return await ctx.db.insert("users", {
    tokenIdentifier,
    clerkUserId: subject,
    name,
    email: `${subject.replace("_", "-")}@example.invalid`,
    emailVerified: true,
    role: "user",
    isTrusted: false,
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * Creates an unreturned loan between the demo users that was due
 * `daysOverdue` days ago (in APP_TIMEZONE). Returns its ID.
 */
export const seedOverdueLoan = internalMutation({
  args: { daysOverdue: v.number() },
  returns: v.id("loans"),
  handler: async (ctx, { daysOverdue }) => {
    assertLocalDeployment();
    if (!Number.isInteger(daysOverdue) || daysOverdue < 1 || daysOverdue > 60) {
      throw new Error("daysOverdue must be a whole number from 1 to 60");
    }
    return (await insertOverdueLoan(ctx, daysOverdue)).loanId;
  },
});

/**
 * Creates a demo overdue loan whose "request approved" notification has
 * used up all its automatic delivery attempts, as if n8n had been down for
 * over an hour. For exercising the admin retry on /admin/automation.
 */
export const seedFailedEvent = internalMutation({
  args: {},
  returns: v.id("automationEvents"),
  handler: async (ctx) => {
    assertLocalDeployment();
    const { requestId, loanId } = await insertOverdueLoan(ctx, 1);
    const now = Date.now();
    return await ctx.db.insert("automationEvents", {
      key: requestEventKey(requestId, "request.approved"),
      type: "request.approved",
      requestId,
      loanId,
      status: "failed",
      attempts: MAX_ATTEMPTS,
      lastErrorCode: "n8n_unreachable",
      createdAt: now,
      updatedAt: now,
      nextAttemptAt: now,
    });
  },
});

async function insertOverdueLoan(
  ctx: Pick<MutationCtx, "db">,
  daysOverdue: number,
): Promise<{ requestId: Id<"borrowRequests">; loanId: Id<"loans"> }> {
  const lenderId = await demoUser(ctx, "lender");
  const borrowerId = await demoUser(ctx, "borrower");
  const now = Date.now();
  const dueDate = addDays(today(), -daysOverdue);
  const startDate = addDays(dueDate, -2);

  const toolId = await ctx.db.insert("tools", {
    ownerId: lenderId,
    name: DEMO_TOOL_NAME,
    category: "other",
    condition: "good",
    description: "Demo data for testing overdue reminders locally.",
    isLendingEnabled: false,
    createdAt: now,
    updatedAt: now,
  });
  const requestId = await ctx.db.insert("borrowRequests", {
    toolId,
    ownerId: lenderId,
    borrowerId,
    startDate,
    endDate: dueDate,
    status: "approved",
    createdAt: now,
    updatedAt: now,
    decidedAt: now,
    decidedById: lenderId,
  });
  const loanId = await ctx.db.insert("loans", {
    toolId,
    lenderId,
    borrowerId,
    requestId,
    toolSnapshot: {
      name: DEMO_TOOL_NAME,
      category: "other",
      condition: "good",
      description: "Demo data for testing overdue reminders locally.",
    },
    startDate,
    dueDate,
    status: "active",
    createdAt: now,
    updatedAt: now,
  });
  return { requestId, loanId };
}

/** Deletes the demo users and everything that belongs to them. */
export const clearDemoData = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx) => {
    assertLocalDeployment();
    let deleted = 0;
    for (const which of ["lender", "borrower"] as const) {
      const tokenIdentifier = `${DEMO_ISSUER}|${DEMO_USERS[which].subject}`;
      const user = await ctx.db
        .query("users")
        .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
        .unique();
      if (user === null) continue;

      const loans = await ctx.db
        .query("loans")
        .withIndex("by_lender_created", (q) => q.eq("lenderId", user._id))
        .take(500);
      for (const loan of loans) {
        const events = [
          ...(await ctx.db
            .query("automationEvents")
            .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
            .take(500)),
          ...(await ctx.db
            .query("automationEvents")
            .withIndex("by_request", (q) => q.eq("requestId", loan.requestId))
            .take(500)),
        ].filter((e, i, all) => all.findIndex((o) => o._id === e._id) === i);
        for (const event of events) {
          const eventAudits = await ctx.db
            .query("auditLogs")
            .withIndex("by_target", (q) =>
              q.eq("targetType", "automationEvent").eq("targetId", event._id),
            )
            .take(100);
          for (const audit of eventAudits)
            await ctx.db.delete("auditLogs", audit._id);
          deleted += eventAudits.length;
          const sent = await ctx.db
            .query("mockNotifications")
            .withIndex("by_event_key", (q) => q.eq("eventKey", event.key))
            .take(10);
          for (const row of sent)
            await ctx.db.delete("mockNotifications", row._id);
          await ctx.db.delete("automationEvents", event._id);
          deleted += 1 + sent.length;
        }
        const audits = await ctx.db
          .query("auditLogs")
          .withIndex("by_target", (q) =>
            q.eq("targetType", "loan").eq("targetId", loan._id),
          )
          .take(100);
        for (const audit of audits) await ctx.db.delete("auditLogs", audit._id);
        await ctx.db.delete("loans", loan._id);
        await ctx.db.delete("borrowRequests", loan.requestId);
        await ctx.db.delete("tools", loan.toolId);
        deleted += 3 + audits.length;
      }
      await ctx.db.delete("users", user._id);
      deleted += 1;
    }
    return { deleted };
  },
});
