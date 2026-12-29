import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import {
  env,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { today } from "./lib/config";
import { addDays } from "./lib/dates";
import { requestEventKey } from "./lib/eventKeys";
import { MAX_ATTEMPTS } from "./lib/retryPolicy";

// Development-only demo and test data. Internal functions (CLI or admin key
// only), and every one refuses to run anywhere but a local deployment:
//
//   npx convex run devTools:seedOverdueLoan '{"daysOverdue":3}'
//   npx convex run devTools:seedFailedEvent
//   npm run check:race   (seedApprovalRace and raceState, see the script)
//   npx convex run devTools:clearDemoData
//   npm run test:e2e     (clearE2eData and e2eEvents, see tests/e2e)
//
// Demo users have the issuer "lendloop-demo" and non-routable
// @example.invalid emails, and their listings are paused, so they never
// appear in the public list or Browse. E2E users are Clerk test-mode
// accounts (+clerk_test@example.com).
//
// The two clear functions delete only the given demo or test users and what
// is theirs alone. If any loan, request or audit entry involves a user
// outside that set (say a real member requested a test listing), they delete
// nothing and say so.

const DEMO_ISSUER = "lendloop-demo";
const DEMO_USERS = {
  lender: { subject: "demo_lender", name: "Demo Lender" },
  borrower: { subject: "demo_borrower", name: "Demo Borrower" },
  second: { subject: "demo_second_borrower", name: "Demo Second Borrower" },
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

/**
 * A demo listing with two overlapping pending requests from two demo
 * borrowers, for racing two approvals against the real backend
 * (scripts/race-check.mts). Returns what the script needs.
 */
export const seedApprovalRace = internalMutation({
  args: {},
  returns: v.object({
    lenderTokenIdentifier: v.string(),
    requestIds: v.array(v.id("borrowRequests")),
  }),
  handler: async (ctx) => {
    assertLocalDeployment();
    const lenderId = await demoUser(ctx, "lender");
    const borrowers = [
      await demoUser(ctx, "borrower"),
      await demoUser(ctx, "second"),
    ];
    const now = Date.now();
    const toolId = await ctx.db.insert("tools", {
      ownerId: lenderId,
      name: DEMO_TOOL_NAME,
      category: "other",
      condition: "good",
      description: "Demo data for racing two approvals locally.",
      isLendingEnabled: false,
      createdAt: now,
      updatedAt: now,
    });
    // Same dates for both, starting tomorrow, so at most one can be approved.
    const startDate = addDays(today(), 1);
    const requestIds = [];
    for (const borrowerId of borrowers) {
      requestIds.push(
        await ctx.db.insert("borrowRequests", {
          toolId,
          ownerId: lenderId,
          borrowerId,
          startDate,
          endDate: addDays(startDate, 2),
          status: "pending",
          createdAt: now,
          updatedAt: now,
        }),
      );
    }
    return {
      lenderTokenIdentifier: `${DEMO_ISSUER}|${DEMO_USERS.lender.subject}`,
      requestIds,
    };
  },
});

/** Request statuses and loan count after a race, for the race script. */
export const raceState = internalQuery({
  args: { requestIds: v.array(v.id("borrowRequests")) },
  returns: v.object({ statuses: v.array(v.string()), loans: v.number() }),
  handler: async (ctx, { requestIds }) => {
    assertLocalDeployment();
    const statuses = [];
    let loans = 0;
    for (const requestId of requestIds) {
      statuses.push(
        (await ctx.db.get("borrowRequests", requestId))?.status ?? "missing",
      );
      loans += (
        await ctx.db
          .query("loans")
          .withIndex("by_request", (q) => q.eq("requestId", requestId))
          .take(10)
      ).length;
    }
    return { statuses, loans };
  },
});

type Deletion = {
  users: Id<"users">[];
  loans: Doc<"loans">[];
  requests: Doc<"borrowRequests">[];
  tools: Doc<"tools">[];
  events: Doc<"automationEvents">[];
  notifications: Doc<"mockNotifications">[];
  audits: Doc<"auditLogs">[];
};

function uniqueById<T extends { _id: string }>(docs: T[]): T[] {
  return docs.filter((d, i) => docs.findIndex((o) => o._id === d._id) === i);
}

/**
 * Everything that belongs only to the given users: loans and requests where
 * both parties are in the set, their listings, outbox events, mock
 * notifications and audit entries made by them or by the system. Throws,
 * deleting nothing, if anything involves a user outside the set.
 */
async function planDeletion(
  ctx: Pick<MutationCtx, "db">,
  userIds: Id<"users">[],
): Promise<Deletion> {
  const inSet = (id: Id<"users"> | undefined) =>
    id !== undefined && userIds.includes(id);
  const loans: Doc<"loans">[] = [];
  const requests: Doc<"borrowRequests">[] = [];
  const tools: Doc<"tools">[] = [];
  for (const userId of userIds) {
    loans.push(
      ...(await ctx.db
        .query("loans")
        .withIndex("by_lender_created", (q) => q.eq("lenderId", userId))
        .take(500)),
      ...(await ctx.db
        .query("loans")
        .withIndex("by_borrower_created", (q) => q.eq("borrowerId", userId))
        .take(500)),
    );
    requests.push(
      ...(await ctx.db
        .query("borrowRequests")
        .withIndex("by_owner", (q) => q.eq("ownerId", userId))
        .take(500)),
      ...(await ctx.db
        .query("borrowRequests")
        .withIndex("by_borrower", (q) => q.eq("borrowerId", userId))
        .take(500)),
    );
    tools.push(
      ...(await ctx.db
        .query("tools")
        .withIndex("by_owner", (q) => q.eq("ownerId", userId))
        .take(500)),
    );
  }
  const plan: Deletion = {
    users: userIds,
    loans: uniqueById(loans),
    requests: uniqueById(requests),
    tools: uniqueById(tools),
    events: [],
    notifications: [],
    audits: [],
  };

  const outside =
    plan.loans.filter((l) => !inSet(l.lenderId) || !inSet(l.borrowerId))
      .length +
    plan.requests.filter((r) => !inSet(r.ownerId) || !inSet(r.borrowerId))
      .length;

  const events: Doc<"automationEvents">[] = [];
  for (const loan of plan.loans) {
    events.push(
      ...(await ctx.db
        .query("automationEvents")
        .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
        .take(500)),
    );
  }
  for (const request of plan.requests) {
    events.push(
      ...(await ctx.db
        .query("automationEvents")
        .withIndex("by_request", (q) => q.eq("requestId", request._id))
        .take(500)),
    );
  }
  plan.events = uniqueById(events);
  for (const event of plan.events) {
    plan.notifications.push(
      ...(await ctx.db
        .query("mockNotifications")
        .withIndex("by_event_key", (q) => q.eq("eventKey", event.key))
        .take(10)),
    );
  }

  const targets: (readonly [Doc<"auditLogs">["targetType"], string])[] = [
    ...plan.users.map((id) => ["user", id] as const),
    ...plan.tools.map((t) => ["tool", t._id] as const),
    ...plan.requests.map((r) => ["borrowRequest", r._id] as const),
    ...plan.loans.map((l) => ["loan", l._id] as const),
    ...plan.events.map((e) => ["automationEvent", e._id] as const),
  ];
  for (const [targetType, targetId] of targets) {
    plan.audits.push(
      ...(await ctx.db
        .query("auditLogs")
        .withIndex("by_target", (q) =>
          q.eq("targetType", targetType).eq("targetId", targetId),
        )
        .take(100)),
    );
  }
  // Entries by someone outside the set (an admin removing a test listing,
  // say) are theirs, not test data.
  const foreignAudits = plan.audits.filter(
    (a) => a.actorId !== undefined && !inSet(a.actorId),
  ).length;

  if (outside + foreignAudits > 0) {
    throw new Error(
      `Not deleting: ${outside} loan(s) or request(s) and ${foreignAudits} audit entr(y/ies) involve users outside the demo/test set. Remove or resolve those first.`,
    );
  }
  return plan;
}

async function applyDeletion(
  ctx: Pick<MutationCtx, "db">,
  plan: Deletion,
): Promise<number> {
  for (const a of plan.audits) await ctx.db.delete("auditLogs", a._id);
  for (const n of plan.notifications) {
    await ctx.db.delete("mockNotifications", n._id);
  }
  for (const e of plan.events) await ctx.db.delete("automationEvents", e._id);
  for (const l of plan.loans) await ctx.db.delete("loans", l._id);
  for (const r of plan.requests) await ctx.db.delete("borrowRequests", r._id);
  for (const t of plan.tools) await ctx.db.delete("tools", t._id);
  for (const id of plan.users) await ctx.db.delete("users", id);
  return (
    plan.audits.length +
    plan.notifications.length +
    plan.events.length +
    plan.loans.length +
    plan.requests.length +
    plan.tools.length +
    plan.users.length
  );
}

async function demoUserIds(ctx: Pick<MutationCtx, "db">) {
  const ids: Id<"users">[] = [];
  for (const { subject } of Object.values(DEMO_USERS)) {
    const user = await ctx.db
      .query("users")
      .withIndex("by_token", (q) =>
        q.eq("tokenIdentifier", `${DEMO_ISSUER}|${subject}`),
      )
      .unique();
    if (user !== null) ids.push(user._id);
  }
  return ids;
}

/** Deletes the demo users and everything that is theirs alone. */
export const clearDemoData = internalMutation({
  args: {},
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx) => {
    assertLocalDeployment();
    const plan = await planDeletion(ctx, await demoUserIds(ctx));
    return { deleted: await applyDeletion(ctx, plan) };
  },
});

// Clerk's test-mode addresses; only such accounts can be cleared.
const E2E_EMAIL = /^[a-z0-9-]+\+clerk_test@example\.com$/;

/**
 * Deletes the LendLoop data of the Playwright test users (see
 * scripts/e2e-users.mts), by exact email. Refuses anything but Clerk
 * test-mode addresses. Their user rows go too; `users.ensure` recreates them
 * on the next sign-in.
 */
export const clearE2eData = internalMutation({
  args: { emails: v.array(v.string()) },
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx, { emails }) => {
    assertLocalDeployment();
    if (emails.length > 10 || !emails.every((e) => E2E_EMAIL.test(e))) {
      throw new Error("clearE2eData only clears +clerk_test@example.com users");
    }
    // A local deployment has few users; there is no index on email.
    const userIds = (await ctx.db.query("users").take(1000))
      .filter((u) => u.email !== undefined && emails.includes(u.email))
      .map((u) => u._id);
    const plan = await planDeletion(ctx, userIds);
    return { deleted: await applyDeletion(ctx, plan) };
  },
});

/**
 * Outbox events for one listing of a Playwright test user (by exact name),
 * so an E2E test can confirm n8n delivered its notifications. Same email
 * restriction as clearE2eData.
 */
export const e2eEvents = internalQuery({
  args: { ownerEmail: v.string(), toolName: v.string() },
  returns: v.array(
    v.object({ type: v.string(), status: v.string(), sent: v.boolean() }),
  ),
  handler: async (ctx, { ownerEmail, toolName }) => {
    assertLocalDeployment();
    if (!E2E_EMAIL.test(ownerEmail)) {
      throw new Error("e2eEvents only reads +clerk_test@example.com users");
    }
    const owner = (await ctx.db.query("users").take(1000)).find(
      (u) => u.email === ownerEmail,
    );
    if (owner === undefined) return [];
    const tool = (
      await ctx.db
        .query("tools")
        .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
        .take(100)
    ).find((t) => t.name === toolName);
    if (tool === undefined) return [];
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_owner", (q) => q.eq("ownerId", owner._id))
      .take(100);
    const out = [];
    for (const request of requests.filter((r) => r.toolId === tool._id)) {
      const events = await ctx.db
        .query("automationEvents")
        .withIndex("by_request", (q) => q.eq("requestId", request._id))
        .take(20);
      for (const event of events) {
        const sent = await ctx.db
          .query("mockNotifications")
          .withIndex("by_event_key", (q) => q.eq("eventKey", event.key))
          .first();
        out.push({
          type: event.type,
          status: event.status,
          sent: sent !== null,
        });
      }
    }
    return out;
  },
});
