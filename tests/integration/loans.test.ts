import { describe, expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import * as loansModule from "../../convex/loans";
import {
  auditActions,
  dayFromToday,
  expectAppError,
  identityFor,
  insertLoan,
  insertTool,
  insertUser,
  internalFunctions,
  newTest,
  publicFunctions,
  type TestConvex,
} from "./setup";

async function world() {
  const t = newTest();
  const ownerId = await insertUser(t, "user_owner", {
    name: "Olu Owner",
    email: "olu@example.com",
  });
  const borrowerId = await insertUser(t, "user_borrower", {
    name: "Bimpe Borrower",
    email: "bimpe@example.com",
  });
  const secondId = await insertUser(t, "user_second", { name: "Sade Second" });
  await insertUser(t, "user_stranger");
  await insertUser(t, "user_admin", { role: "admin" });
  const toolId = await insertTool(t, ownerId);
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  const requestAs = (subject: string, start: number, end: number) =>
    as(subject).mutation(api.requests.create, {
      toolId,
      startDate: dayFromToday(start),
      endDate: dayFromToday(end),
    });
  return { t, as, requestAs, ownerId, borrowerId, secondId, toolId };
}

async function countLoans(t: TestConvex): Promise<number> {
  return (await t.run((ctx) => ctx.db.query("loans").take(100))).length;
}

async function events(t: TestConvex) {
  return await t.run((ctx) => ctx.db.query("automationEvents").take(200));
}

async function setEventStatus(
  t: TestConvex,
  requestId: Id<"borrowRequests">,
  type: string,
  status: "completed" | "claimed",
) {
  await t.run(async (ctx) => {
    const event = (
      await ctx.db
        .query("automationEvents")
        .withIndex("by_request", (q) => q.eq("requestId", requestId))
        .take(10)
    ).find((e) => e.type === type);
    if (event === undefined) throw new Error(`no ${type} event`);
    await ctx.db.patch("automationEvents", event._id, {
      status,
      ...(status === "claimed" && {
        claimToken: "token",
        leaseUntil: Date.now() + 60_000,
      }),
    });
  });
}

describe("requests.approve", () => {
  it("creates a loan with a snapshot and records audit and notification", async () => {
    const { t, as, requestAs, ownerId, borrowerId, toolId } = await world();
    const requestId = await requestAs("user_borrower", 1, 3);
    const loanId = await as("user_owner").mutation(api.requests.approve, {
      requestId,
    });

    const loan = await t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan).toMatchObject({
      toolId,
      lenderId: ownerId,
      borrowerId,
      requestId,
      startDate: dayFromToday(1),
      dueDate: dayFromToday(3),
      status: "active",
      toolSnapshot: { name: "Cordless drill", condition: "good" },
    });
    expect(
      await t.run((ctx) => ctx.db.get("borrowRequests", requestId)),
    ).toMatchObject({ status: "approved", decidedById: ownerId });
    expect(await auditActions(t, "borrowRequest", requestId)).toEqual([
      "request.created",
      "request.approved",
    ]);
    expect(await auditActions(t, "loan", loanId)).toEqual(["loan.created"]);
    expect((await events(t)).map((e) => e.type).sort()).toEqual([
      "request.approved",
      "request.created",
    ]);
  });

  it("is idempotent: repeated approval returns the same loan, no duplicates", async () => {
    const { t, as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 1, 3);
    const asOwner = as("user_owner");
    const first = await asOwner.mutation(api.requests.approve, { requestId });
    const second = await asOwner.mutation(api.requests.approve, { requestId });

    expect(second).toBe(first);
    expect(await countLoans(t)).toBe(1);
    expect(await auditActions(t, "borrowRequest", requestId)).toEqual([
      "request.created",
      "request.approved",
    ]);
    expect(
      (await events(t)).filter((e) => e.type === "request.approved"),
    ).toHaveLength(1);
  });

  it("only the tool's owner can approve", async () => {
    const { as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 1, 3);
    await expectAppError(
      as("user_borrower").mutation(api.requests.approve, { requestId }),
      "FORBIDDEN",
    );
    for (const subject of ["user_stranger", "user_second", "user_admin"]) {
      await expectAppError(
        as(subject).mutation(api.requests.approve, { requestId }),
        "NOT_FOUND",
      );
    }
  });

  it("refuses requests that are no longer pending", async () => {
    const { as, requestAs } = await world();
    const declined = await requestAs("user_borrower", 1, 2);
    await as("user_owner").mutation(api.requests.decline, {
      requestId: declined,
    });
    const cancelled = await requestAs("user_borrower", 4, 5);
    await as("user_borrower").mutation(api.requests.cancel, {
      requestId: cancelled,
    });
    for (const requestId of [declined, cancelled]) {
      await expectAppError(
        as("user_owner").mutation(api.requests.approve, { requestId }),
        "CONFLICT",
      );
    }
  });

  it("refuses when the dates are no longer available", async () => {
    const { t, as, requestAs, ownerId, secondId, toolId } = await world();
    const requestId = await requestAs("user_borrower", 5, 8);
    // Another loan now covers part of the range.
    await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(7),
      dueDate: dayFromToday(9),
    });
    await expectAppError(
      as("user_owner").mutation(api.requests.approve, { requestId }),
      "CONFLICT",
    );
    expect(await countLoans(t)).toBe(1);
  });

  it("refuses while the tool is overdue, after removal, or once the start has passed", async () => {
    const { t, as, requestAs, ownerId, secondId, toolId } = await world();
    const requestId = await requestAs("user_borrower", 10, 12);

    const overdueLoan = await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(-4),
      dueDate: dayFromToday(-1),
    });
    await expectAppError(
      as("user_owner").mutation(api.requests.approve, { requestId }),
      "CONFLICT",
    );
    await t.run((ctx) =>
      ctx.db.patch("loans", overdueLoan, { status: "returned" }),
    );

    await t.run((ctx) =>
      ctx.db.patch("borrowRequests", requestId, {
        startDate: dayFromToday(-1),
      }),
    );
    await expectAppError(
      as("user_owner").mutation(api.requests.approve, { requestId }),
      "CONFLICT",
    );

    await t.run((ctx) =>
      ctx.db.patch("tools", toolId, { archivedAt: Date.now() }),
    );
    await expectAppError(
      as("user_owner").mutation(api.requests.approve, { requestId }),
      "CONFLICT",
    );
  });

  it("allows only one of two conflicting approvals sent at once", async () => {
    const { t, as, requestAs } = await world();
    const first = await requestAs("user_borrower", 1, 4);
    const second = await requestAs("user_second", 3, 6);
    const asOwner = as("user_owner");

    const results = await Promise.allSettled([
      asOwner.mutation(api.requests.approve, { requestId: first }),
      asOwner.mutation(api.requests.approve, { requestId: second }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await countLoans(t)).toBe(1);
    const statuses = await t.run(async (ctx) =>
      Promise.all(
        [first, second].map(
          async (id) => (await ctx.db.get("borrowRequests", id))?.status,
        ),
      ),
    );
    expect(statuses.sort()).toEqual(["approved", "declined"]);
  });

  it("declines overlapping pending requests with audit and notification each", async () => {
    const { t, as, requestAs, ownerId } = await world();
    const chosen = await requestAs("user_borrower", 5, 8);
    const overlapA = await requestAs("user_second", 7, 9);
    const overlapB = await requestAs("user_stranger", 1, 5);
    const separate = await requestAs("user_second", 10, 12);

    await as("user_owner").mutation(api.requests.approve, {
      requestId: chosen,
    });

    for (const id of [overlapA, overlapB]) {
      expect(
        await t.run((ctx) => ctx.db.get("borrowRequests", id)),
      ).toMatchObject({
        status: "declined",
        decisionReason: "superseded",
        supersededByRequestId: chosen,
        decidedById: ownerId,
      });
      expect(await auditActions(t, "borrowRequest", id)).toEqual([
        "request.created",
        "request.declined",
      ]);
    }
    expect(
      (await t.run((ctx) => ctx.db.get("borrowRequests", separate)))?.status,
    ).toBe("pending");

    const declinedEvents = (await events(t)).filter(
      (e) => e.type === "request.declined",
    );
    expect(declinedEvents.map((e) => e.requestId).sort()).toEqual(
      [overlapA, overlapB].sort(),
    );
  });
});

describe("cancelling an approved request", () => {
  it("before the start: cancels the loan, withdraws the undelivered approval notice and sends a cancellation", async () => {
    const { t, as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 2, 4);
    const loanId = await as("user_owner").mutation(api.requests.approve, {
      requestId,
    });
    await as("user_borrower").mutation(api.requests.cancel, { requestId });

    expect(await t.run((ctx) => ctx.db.get("loans", loanId))).toMatchObject({
      status: "cancelled",
    });
    expect(
      await t.run((ctx) => ctx.db.get("borrowRequests", requestId)),
    ).toMatchObject({
      status: "cancelled",
      decisionReason: "borrower_cancelled",
    });
    const byType = Object.fromEntries(
      (await events(t)).map((e) => [e.type, e.status]),
    );
    expect(byType).toMatchObject({
      "request.approved": "cancelled",
      "request.cancelled": "pending",
    });
    expect(await auditActions(t, "loan", loanId)).toEqual([
      "loan.created",
      "loan.cancelled",
    ]);
  });

  it("still sends the cancellation when the approval was already delivered", async () => {
    const { t, as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 2, 4);
    await as("user_owner").mutation(api.requests.approve, { requestId });
    await setEventStatus(t, requestId, "request.approved", "completed");

    await as("user_borrower").mutation(api.requests.cancel, { requestId });
    const byType = Object.fromEntries(
      (await events(t)).map((e) => [e.type, e.status]),
    );
    expect(byType).toMatchObject({
      "request.approved": "completed",
      "request.cancelled": "pending",
    });
  });

  it("withdraws a claimed approval notice and clears its claim", async () => {
    const { t, as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 2, 4);
    await as("user_owner").mutation(api.requests.approve, { requestId });
    await setEventStatus(t, requestId, "request.approved", "claimed");
    await as("user_borrower").mutation(api.requests.cancel, { requestId });

    const approval = (await events(t)).find(
      (e) => e.type === "request.approved",
    );
    expect(approval).toMatchObject({ status: "cancelled" });
    expect(approval).not.toHaveProperty("claimToken");
  });

  it("is refused once the loan has started", async () => {
    const { t, as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 0, 3);
    await as("user_owner").mutation(api.requests.approve, { requestId });
    await expectAppError(
      as("user_borrower").mutation(api.requests.cancel, { requestId }),
      "CONFLICT",
    );
    expect(await countLoans(t)).toBe(1);
  });
});

describe("loans.markReturned", () => {
  async function approvedLoan() {
    const w = await world();
    const requestId = await w.requestAs("user_borrower", 0, 2);
    const loanId = await w.as("user_owner").mutation(api.requests.approve, {
      requestId,
    });
    return { ...w, loanId };
  }

  it("lets the lender return once; repeats keep the first return and audit", async () => {
    const { t, as, ownerId, loanId } = await approvedLoan();
    const asOwner = as("user_owner");
    await asOwner.mutation(api.loans.markReturned, { loanId });
    const first = await t.run((ctx) => ctx.db.get("loans", loanId));
    await asOwner.mutation(api.loans.markReturned, { loanId });
    const second = await t.run((ctx) => ctx.db.get("loans", loanId));

    expect(first).toMatchObject({ status: "returned", returnedById: ownerId });
    expect(second?.returnedAt).toBe(first?.returnedAt);
    expect(await auditActions(t, "loan", loanId)).toEqual([
      "loan.created",
      "loan.returned",
    ]);
  });

  it("refuses the borrower and hides the loan from everyone else", async () => {
    const { t, as, loanId } = await approvedLoan();
    await expectAppError(
      as("user_borrower").mutation(api.loans.markReturned, { loanId }),
      "FORBIDDEN",
    );
    for (const subject of ["user_stranger", "user_admin"]) {
      await expectAppError(
        as(subject).mutation(api.loans.markReturned, { loanId }),
        "NOT_FOUND",
      );
    }
    expect((await t.run((ctx) => ctx.db.get("loans", loanId)))?.status).toBe(
      "active",
    );
  });

  it("refuses a cancelled loan", async () => {
    const { t, as, ownerId, borrowerId, toolId } = await world();
    const loanId = await insertLoan(t, toolId, ownerId, borrowerId, {
      status: "cancelled",
    });
    await expectAppError(
      as("user_owner").mutation(api.loans.markReturned, { loanId }),
      "CONFLICT",
    );
  });

  it("cancels reminders not yet sent and frees the dates", async () => {
    const { t, as, loanId, toolId } = await approvedLoan();
    await t.run((ctx) =>
      ctx.db.insert("automationEvents", {
        key: `loan:${loanId}:overdue:2027-01-01`,
        type: "loan.overdue_reminder",
        loanId,
        status: "pending",
        attempts: 0,
        createdAt: 0,
        updatedAt: 0,
        nextAttemptAt: 0,
      }),
    );
    await as("user_owner").mutation(api.loans.markReturned, { loanId });

    const reminder = (await events(t)).find(
      (e) => e.type === "loan.overdue_reminder",
    );
    expect(reminder?.status).toBe("cancelled");
    // The same dates can be requested again.
    await as("user_second").mutation(api.requests.create, {
      toolId,
      startDate: dayFromToday(0),
      endDate: dayFromToday(2),
    });
  });
});

describe("loan queries", () => {
  it("active and history show each participant their side only", async () => {
    const { as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 1, 3);
    await as("user_owner").mutation(api.requests.approve, { requestId });

    const lending = await as("user_owner").query(api.loans.active, {});
    const borrowing = await as("user_borrower").query(api.loans.active, {});
    expect(lending).toHaveLength(1);
    expect(lending[0]).toMatchObject({
      role: "lender",
      counterpartName: "Bimpe Borrower",
    });
    expect(borrowing[0]).toMatchObject({
      role: "borrower",
      counterpartName: "Olu Owner",
    });
    expect(JSON.stringify([lending, borrowing])).not.toMatch(/@example\.com/);
    expect(await as("user_stranger").query(api.loans.active, {})).toEqual([]);

    const history = await as("user_borrower").query(api.loans.history, {
      paginationOpts: { numItems: 10, cursor: null },
      role: "borrower",
    });
    expect(history.page).toHaveLength(1);
  });

  it("get shows contact details to participants only", async () => {
    const { as, requestAs } = await world();
    const requestId = await requestAs("user_borrower", 1, 3);
    const loanId = await as("user_owner").mutation(api.requests.approve, {
      requestId,
    });

    expect(
      await as("user_borrower").query(api.loans.get, { loanId }),
    ).toMatchObject({
      counterpartName: "Olu Owner",
      counterpartEmail: "olu@example.com",
    });
    expect(
      await as("user_owner").query(api.loans.get, { loanId }),
    ).toMatchObject({ counterpartEmail: "bimpe@example.com" });
    for (const subject of ["user_stranger", "user_admin"]) {
      await expectAppError(
        as(subject).query(api.loans.get, { loanId }),
        "NOT_FOUND",
      );
    }
  });
});

describe("loans.projectOverdue (internal)", () => {
  it("marks past-due active loans overdue and nothing else, idempotently", async () => {
    const { t, ownerId, borrowerId, toolId } = await world();
    const pastDue = await insertLoan(t, toolId, ownerId, borrowerId, {
      startDate: dayFromToday(-5),
      dueDate: dayFromToday(-1),
    });
    const dueToday = await insertLoan(t, toolId, ownerId, borrowerId, {
      startDate: dayFromToday(-2),
      dueDate: dayFromToday(0),
    });
    const returned = await insertLoan(t, toolId, ownerId, borrowerId, {
      startDate: dayFromToday(-5),
      dueDate: dayFromToday(-1),
      status: "returned",
    });

    expect(await t.mutation(internal.loans.projectOverdue, {})).toBe(1);
    expect(await t.mutation(internal.loans.projectOverdue, {})).toBe(0);

    const statuses = await t.run(async (ctx) =>
      Promise.all(
        [pastDue, dueToday, returned].map(
          async (id) => (await ctx.db.get("loans", id))?.status,
        ),
      ),
    );
    expect(statuses).toEqual(["overdue", "active", "returned"]);
  });

  it("is internal, not public", () => {
    expect(internalFunctions(loansModule)).toEqual(["projectOverdue"]);
    expect(publicFunctions(loansModule)).not.toContain("projectOverdue");
  });
});
