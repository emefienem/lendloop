import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { calendarDateIn } from "../../convex/lib/dates";
import { DEFAULT_TIME_ZONE } from "../../convex/lib/config";
import { signedHeaders } from "../../convex/lib/hmac";
import {
  dayFromToday,
  identityFor,
  insertLoan,
  insertTool,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

const INBOUND = "i".repeat(64);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-15T09:00:00Z"));
  process.env.N8N_INBOUND_SECRET = INBOUND;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.N8N_INBOUND_SECRET;
  delete process.env.CONVEX_CLOUD_URL;
});

const todayDate = () => calendarDateIn(DEFAULT_TIME_ZONE, Date.now());
const keyFor = (loanId: Id<"loans">, date = todayDate()) =>
  `loan:${loanId}:overdue:${date}`;

async function world() {
  const t = newTest();
  const lenderId = await insertUser(t, "user_lender", { name: "Olu Lender" });
  const borrowerId = await insertUser(t, "user_borrower", {
    name: "Bimpe Borrower",
    email: "bimpe@example.com",
  });
  const toolId = await insertTool(t, lenderId, { name: "Ladder" });
  const overdue = (daysOverdue: number, extra = {}) =>
    insertLoan(t, toolId, lenderId, borrowerId, {
      startDate: dayFromToday(-daysOverdue - 2),
      dueDate: dayFromToday(-daysOverdue),
      ...extra,
    });
  return { t, lenderId, borrowerId, toolId, overdue };
}

const list = (t: TestConvex) =>
  t.query(internal.automation.listDueReminders, { today: todayDate() });

const claim = (t: TestConvex, key: string, executionId = "exec-a") =>
  t.mutation(internal.automation.claimEvent, {
    key,
    type: "loan.overdue_reminder",
    executionId,
  });

const report = (
  t: TestConvex,
  key: string,
  claimToken: string,
  outcome: "sent" | "failed" = "sent",
  extra: { errorCode?: string; retryable?: boolean } = {},
) =>
  t.mutation(internal.automation.recordResult, {
    key,
    type: "loan.overdue_reminder",
    claimToken,
    executionId: "exec-a",
    outcome,
    ...extra,
  });

async function claimed(t: TestConvex, key: string, executionId?: string) {
  const result = await claim(t, key, executionId);
  if (!result.claimed) throw new Error(`claim refused: ${result.reason}`);
  return result;
}

async function remindersSent(t: TestConvex, loanId: Id<"loans">) {
  const rows = await t.run((ctx) =>
    ctx.db.query("mockNotifications").take(100),
  );
  return rows.filter((r) => r.eventKey.startsWith(`loan:${loanId}:`));
}

async function eventFor(t: TestConvex, key: string) {
  return await t.run((ctx) =>
    ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique(),
  );
}

describe("listDueReminders", () => {
  it("lists overdue loans by their dates, whatever the stored status", async () => {
    const { t, overdue } = await world();
    const projected = await overdue(3, { status: "overdue" });
    const notYetProjected = await overdue(1, { status: "active" });
    await overdue(0); // due today: not overdue yet
    await overdue(2, { status: "returned", returnedAt: Date.now() });
    await overdue(2, { status: "cancelled" });

    const result = await list(t);
    expect(result.reminderDate).toBe(todayDate());
    expect(result.reminders.map((r) => r.key).sort()).toEqual(
      [keyFor(projected), keyFor(notYetProjected)].sort(),
    );
  });

  it("ignores a stale 'overdue' status when the dates say it is not overdue", async () => {
    const { t, overdue } = await world();
    // e.g. projected under a different APP_TIMEZONE: due today, stored overdue.
    await overdue(0, { status: "overdue" });
    expect((await list(t)).reminders).toEqual([]);
  });

  it("leaves out loans already reminded today", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(2);
    const c = await claimed(t, keyFor(loanId));
    await report(t, keyFor(loanId), c.claimToken);
    expect((await list(t)).reminders).toEqual([]);
  });
});

describe("reminder claims (idempotency enforced in Convex)", () => {
  it("creates today's reminder on first claim, addressed to the borrower", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(3);
    const c = await claimed(t, keyFor(loanId));
    expect(c.notification).toMatchObject({
      channel: "mock",
      recipient: { name: "Bimpe Borrower", email: "bimpe@example.com" },
    });
    expect(c.notification.text).toMatch(/now 3 days overdue/);
    expect(await eventFor(t, keyFor(loanId))).toMatchObject({
      type: "loan.overdue_reminder",
      loanId,
      status: "claimed",
      attempts: 1,
    });
  });

  it("sends at most one reminder per loan per day across reruns", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(1);
    const key = keyFor(loanId);
    const first = await claimed(t, key);
    expect(await claim(t, key, "exec-b")).toEqual({
      claimed: false,
      reason: "in_progress",
    });
    await report(t, key, first.claimToken);
    // The workflow running again the same day (rerun, retry, replay).
    expect(await claim(t, key, "exec-c")).toEqual({
      claimed: false,
      reason: "already_completed",
    });
    expect(await report(t, key, first.claimToken)).toMatchObject({
      recorded: false,
    });
    expect(await remindersSent(t, loanId)).toHaveLength(1);
  });

  it("allows only one of two concurrent claims for the same reminder", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(1);
    const results = await Promise.all([
      claim(t, keyFor(loanId), "exec-a"),
      claim(t, keyFor(loanId), "exec-b"),
    ]);
    expect(results.filter((r) => r.claimed)).toHaveLength(1);
    const events = await t.run((ctx) =>
      ctx.db.query("automationEvents").take(10),
    );
    expect(events).toHaveLength(1);
  });

  it("refuses keys for any date other than today", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(3);
    for (const date of [dayFromToday(-1), dayFromToday(1)]) {
      expect(await claim(t, keyFor(loanId, date))).toEqual({
        claimed: false,
        reason: "no_longer_applicable",
      });
    }
    expect(
      await t.run((ctx) => ctx.db.query("automationEvents").take(10)),
    ).toEqual([]);
  });

  it("never reminds about a returned loan", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(2, {
      status: "returned",
      returnedAt: Date.now(),
    });
    expect(await claim(t, keyFor(loanId))).toEqual({
      claimed: false,
      reason: "no_longer_applicable",
    });
    expect(await remindersSent(t, loanId)).toEqual([]);
  });

  it("drops a claimed reminder if the loan is returned before the result", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(2);
    const key = keyFor(loanId);
    const c = await claimed(t, key);

    await t
      .withIdentity(identityFor("user_lender"))
      .mutation(api.loans.markReturned, { loanId });

    expect((await eventFor(t, key))?.status).toBe("cancelled");
    expect(await report(t, key, c.claimToken)).toEqual({
      recorded: false,
      reason: "not_claimed",
    });
    expect(await remindersSent(t, loanId)).toEqual([]);
  });

  it("retries a failed send on the next run the same day", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(2);
    const key = keyFor(loanId);
    const first = await claimed(t, key);
    await report(t, key, first.claimToken, "failed", {
      errorCode: "smtp_timeout",
      retryable: true,
    });
    expect((await list(t)).reminders.map((r) => r.key)).toEqual([key]);

    const second = await claimed(t, key, "exec-b");
    expect((await eventFor(t, key))?.attempts).toBe(2);
    await report(t, key, second.claimToken);
    expect(await remindersSent(t, loanId)).toHaveLength(1);
  });

  it("sends a new reminder the next day and retires yesterday's undelivered one", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(1);
    const yesterdayKey = keyFor(loanId);
    await claimed(t, yesterdayKey); // claimed, never completed

    vi.setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
    const todayKey = keyFor(loanId);
    expect(todayKey).not.toBe(yesterdayKey);
    const c = await claimed(t, todayKey);
    expect(c.notification.text).toMatch(/now 2 days overdue/);
    await report(t, todayKey, c.claimToken);

    expect(await eventFor(t, yesterdayKey)).toMatchObject({
      status: "cancelled",
      lastErrorCode: "superseded_by_newer_reminder",
    });
    expect((await remindersSent(t, loanId)).map((r) => r.eventKey)).toEqual([
      todayKey,
    ]);
  });

  it("is never pushed by the request dispatcher", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(1);
    await claimed(t, keyFor(loanId));
    vi.setSystemTime(new Date(Date.now() + 10 * 60 * 1000));
    // Lease expiry returns it to pending, but the dispatcher skips reminders.
    expect(await t.mutation(internal.automation.leaseDueEvents, {})).toEqual(
      [],
    );
  });
});

describe("POST /automation/overdue", () => {
  async function post(t: TestConvex, payload: unknown, secret = INBOUND) {
    const body = JSON.stringify(payload);
    return await t.fetch("/automation/overdue", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(await signedHeaders(secret, body)),
      },
      body,
    });
  }

  it("returns today's reminder keys to a signed caller", async () => {
    const { t, overdue } = await world();
    const loanId = await overdue(2);
    const res = await post(t, { executionId: "exec-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      reminderDate: todayDate(),
      reminders: [{ key: keyFor(loanId), type: "loan.overdue_reminder" }],
    });
  });

  it("rejects unsigned and malformed requests", async () => {
    const { t } = await world();
    expect((await post(t, { executionId: "x" }, "o".repeat(64))).status).toBe(
      401,
    );
    expect((await post(t, { executionId: "has spaces" })).status).toBe(400);
  });
});

describe("devTools (local demo data)", () => {
  it("refuses to run on a non-local deployment", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "https://happy-animal-123.convex.cloud";
    await expect(
      t.mutation(internal.devTools.seedOverdueLoan, { daysOverdue: 2 }),
    ).rejects.toThrow(/local deployment/);
  });

  it("seeds a paused, clearly labelled overdue loan and clears it again", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    const loanId = await t.mutation(internal.devTools.seedOverdueLoan, {
      daysOverdue: 2,
    });
    expect((await list(t)).reminders.map((r) => r.key)).toEqual([
      keyFor(loanId),
    ]);
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);

    const c = await claimed(t, keyFor(loanId));
    await report(t, keyFor(loanId), c.claimToken);
    await t.mutation(internal.devTools.clearDemoData, {});
    const leftovers = await t.run(async (ctx) => ({
      users: (await ctx.db.query("users").take(10)).length,
      loans: (await ctx.db.query("loans").take(10)).length,
      events: (await ctx.db.query("automationEvents").take(10)).length,
      mock: (await ctx.db.query("mockNotifications").take(10)).length,
    }));
    expect(leftovers).toEqual({ users: 0, loans: 0, events: 0, mock: 0 });
  });

  it("seeds an approval race whose outcome clearDemoData removes entirely", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    await insertUser(t, "user_real");
    const before = await counts(t);
    const { lenderTokenIdentifier, requestIds } = await t.mutation(
      internal.devTools.seedApprovalRace,
      {},
    );
    const asLender = t.withIdentity({
      issuer: "lendloop-demo",
      subject: "demo_lender",
      tokenIdentifier: lenderTokenIdentifier,
    });
    const outcomes = await Promise.allSettled(
      requestIds.map((requestId) =>
        asLender.mutation(api.requests.approve, { requestId }),
      ),
    );
    // In-process the approvals may serialise; the invariant is the same.
    expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
    const state = await t.query(internal.devTools.raceState, { requestIds });
    expect(state.statuses.sort()).toEqual(["approved", "declined"]);
    expect(state.loans).toBe(1);

    await t.mutation(internal.devTools.clearDemoData, {});
    expect(await counts(t)).toEqual(before);
  });
});

describe("devTools.clearE2eData", () => {
  const email = "lendloop-e2e-lender+clerk_test@example.com";

  it("removes a test user's account, listings and audit entries exactly", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    await insertUser(t, "user_real");
    const before = await counts(t);
    const asTester = t.withIdentity(
      identityFor("user_e2e", {
        email,
        email_verified: true,
        name: "E2E Lender",
      }),
    );
    await asTester.mutation(api.users.ensure, {});
    await asTester.mutation(api.tools.create, {
      name: "E2E drill",
      category: "power_tools",
      condition: "good",
      description: "Created by the cleanup test.",
    });
    expect((await counts(t)).audits).toBeGreaterThan(before.audits);

    await t.mutation(internal.devTools.clearE2eData, { emails: [email] });
    expect(await counts(t)).toEqual(before);
  });

  it("deletes nothing when a real member is involved", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    const adminId = await insertUser(t, "user_admin", { role: "admin" });
    const realId = await insertUser(t, "user_real");
    const asTester = t.withIdentity(identityFor("user_e2e", { email }));
    await asTester.mutation(api.users.ensure, {});
    const toolId = await asTester.mutation(api.tools.create, {
      name: "E2E drill",
      category: "power_tools",
      condition: "good",
      description: "Created by the cleanup test.",
    });

    // A real member requests the test listing...
    const tester = await t.run(async (ctx) =>
      (await ctx.db.query("users").take(10)).find((u) => u.email === email),
    );
    await t.run((ctx) =>
      ctx.db.insert("borrowRequests", {
        toolId,
        ownerId: tester!._id,
        borrowerId: realId,
        startDate: "2027-03-20",
        endDate: "2027-03-21",
        status: "pending",
        createdAt: 0,
        updatedAt: 0,
      }),
    );
    let before = await counts(t);
    await expect(
      t.mutation(internal.devTools.clearE2eData, { emails: [email] }),
    ).rejects.toThrow(/outside the demo\/test set/);
    expect(await counts(t)).toEqual(before);

    // ...or borrowed it (a loan with a real party): also refused.
    await t.run(async (ctx) => {
      const r = await ctx.db.query("borrowRequests").first();
      await ctx.db.delete("borrowRequests", r!._id);
    });
    await insertLoan(t, toolId, tester!._id, realId);
    await t.run(async (ctx) => {
      const loan = await ctx.db.query("loans").first();
      const request = await ctx.db.get("borrowRequests", loan!.requestId);
      // insertLoan's request is between the same two users; keep only the loan
      // as the cross-party record under test.
      await ctx.db.patch("borrowRequests", request!._id, {
        borrowerId: tester!._id,
      });
    });
    before = await counts(t);
    await expect(
      t.mutation(internal.devTools.clearE2eData, { emails: [email] }),
    ).rejects.toThrow(/outside the demo\/test set/);
    expect(await counts(t)).toEqual(before);

    // ...or an admin acted on it: also refused.
    await t.run(async (ctx) => {
      const loan = await ctx.db.query("loans").first();
      await ctx.db.delete("borrowRequests", loan!.requestId);
      await ctx.db.delete("loans", loan!._id);
      await ctx.db.insert("auditLogs", {
        actorId: adminId,
        action: "tool.admin_removed",
        targetType: "tool",
        targetId: toolId,
        createdAt: 0,
      });
    });
    before = await counts(t);
    await expect(
      t.mutation(internal.devTools.clearE2eData, { emails: [email] }),
    ).rejects.toThrow(/outside the demo\/test set/);
    expect(await counts(t)).toEqual(before);
  });

  it("leaves unrelated users' data untouched", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    // Real activity: a listing, a request between real members, its outbox
    // event, mock notification and audit entries.
    const ownerId = await insertUser(t, "user_owner", {
      email: "real.owner@example.com",
    });
    const borrowerId = await insertUser(t, "user_borrower", {
      email: "real.borrower@example.com",
    });
    const realTool = await insertTool(t, ownerId);
    await t
      .withIdentity(identityFor("user_borrower"))
      .mutation(api.requests.create, {
        toolId: realTool,
        startDate: dayFromToday(1),
        endDate: dayFromToday(2),
      });
    await t.run(async (ctx) => {
      const event = await ctx.db.query("automationEvents").first();
      await ctx.db.insert("mockNotifications", {
        eventKey: event!.key,
        type: event!.type,
        recipientId: ownerId,
        subject: "New request",
        body: "A real notification.",
        createdAt: 0,
      });
    });
    const before = await counts(t);

    // Test and demo activity alongside it, then both cleanups.
    const asTester = t.withIdentity(identityFor("user_e2e", { email }));
    await asTester.mutation(api.users.ensure, {});
    await asTester.mutation(api.tools.create, {
      name: "E2E drill",
      category: "power_tools",
      condition: "good",
      description: "Created by the cleanup test.",
    });
    await t.mutation(internal.devTools.seedApprovalRace, {});
    await t.mutation(internal.devTools.clearE2eData, { emails: [email] });
    await t.mutation(internal.devTools.clearDemoData, {});

    expect(await counts(t)).toEqual(before);
    expect(
      await t.run((ctx) => ctx.db.get("users", borrowerId)),
    ).not.toBeNull();
  });

  it("refuses anything but Clerk test-mode addresses", async () => {
    const t = newTest();
    process.env.CONVEX_CLOUD_URL = "http://127.0.0.1:3210";
    await insertUser(t, "user_real", { email: "real.person@example.com" });
    for (const emails of [
      ["real.person@example.com"],
      [email, "real.person@example.com"],
    ]) {
      await expect(
        t.mutation(internal.devTools.clearE2eData, { emails }),
      ).rejects.toThrow(/clerk_test/);
    }
    expect((await counts(t)).users).toBe(1);
  });
});

async function counts(t: ReturnType<typeof newTest>) {
  return await t.run(async (ctx) => ({
    users: (await ctx.db.query("users").take(100)).length,
    tools: (await ctx.db.query("tools").take(100)).length,
    requests: (await ctx.db.query("borrowRequests").take(100)).length,
    loans: (await ctx.db.query("loans").take(100)).length,
    events: (await ctx.db.query("automationEvents").take(100)).length,
    notifications: (await ctx.db.query("mockNotifications").take(100)).length,
    audits: (await ctx.db.query("auditLogs").take(100)).length,
  }));
}
