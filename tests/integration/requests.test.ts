import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  auditActions,
  dayFromToday,
  expectAppError,
  identityFor,
  insertLoan,
  insertTool,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

const page = { paginationOpts: { numItems: 20, cursor: null } };

async function world() {
  const t = newTest();
  const ownerId = await insertUser(t, "user_owner", { name: "Olu Owner" });
  const borrowerId = await insertUser(t, "user_borrower", {
    name: "Bimpe Borrower",
    email: "bimpe@example.com",
  });
  const secondId = await insertUser(t, "user_second", { name: "Sade Second" });
  await insertUser(t, "user_stranger");
  await insertUser(t, "user_unverified", { emailVerified: false });
  const toolId = await insertTool(t, ownerId);
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  return { t, as, ownerId, borrowerId, secondId, toolId };
}

function request(
  toolId: Id<"tools">,
  start: number,
  end: number,
  message?: string,
) {
  return {
    toolId,
    startDate: dayFromToday(start),
    endDate: dayFromToday(end),
    ...(message !== undefined && { message }),
  };
}

async function outboxKeys(t: TestConvex): Promise<string[]> {
  const events = await t.run((ctx) =>
    ctx.db.query("automationEvents").take(100),
  );
  return events.map((e) => e.key).sort();
}

describe("requests.create", () => {
  it("rejects anonymous callers", async () => {
    const { t, toolId } = await world();
    await expectAppError(
      t.mutation(api.requests.create, request(toolId, 1, 3)),
      "UNAUTHENTICATED",
    );
  });

  it("creates a pending request with the owner copied from the tool", async () => {
    const { t, as, ownerId, borrowerId, toolId } = await world();
    const requestId = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 0, 2, "  Need it for a shelf.  "),
    );
    const row = await t.run((ctx) => ctx.db.get("borrowRequests", requestId));
    expect(row).toMatchObject({
      toolId,
      ownerId,
      borrowerId,
      status: "pending",
      startDate: dayFromToday(0),
      endDate: dayFromToday(2),
      message: "Need it for a shelf.",
    });
    expect(await auditActions(t, "borrowRequest", requestId)).toEqual([
      "request.created",
    ]);
    expect(await outboxKeys(t)).toEqual([
      `request:${requestId}:request.created`,
    ]);
  });

  it("refuses to let a user borrow their own tool", async () => {
    const { as, toolId } = await world();
    await expectAppError(
      as("user_owner").mutation(api.requests.create, request(toolId, 1, 2)),
      "FORBIDDEN",
    );
  });

  it("requires a verified email", async () => {
    const { as, toolId } = await world();
    await expectAppError(
      as("user_unverified").mutation(
        api.requests.create,
        request(toolId, 1, 2),
      ),
      "FORBIDDEN",
    );
  });

  it.each([
    ["in the past", -1, 2],
    ["ending on the start day", 3, 3],
    ["ending before it starts", 5, 3],
    ["longer than 30 days", 1, 31],
    ["starting more than 180 days ahead", 181, 183],
  ])("rejects a range %s", async (_label, start, end) => {
    const { as, toolId } = await world();
    await expectAppError(
      as("user_borrower").mutation(
        api.requests.create,
        request(toolId, start, end),
      ),
      "INVALID_ARGUMENT",
    );
  });

  it("rejects malformed dates and an over-long message", async () => {
    const { as, toolId } = await world();
    const asBorrower = as("user_borrower");
    await expectAppError(
      asBorrower.mutation(api.requests.create, {
        toolId,
        startDate: "2027-02-30",
        endDate: dayFromToday(5),
      }),
      "INVALID_ARGUMENT",
    );
    await expectAppError(
      asBorrower.mutation(
        api.requests.create,
        request(toolId, 1, 2, "x".repeat(301)),
      ),
      "INVALID_ARGUMENT",
    );
  });

  it("refuses deleted, paused and unknown tools", async () => {
    const { t, as, ownerId, toolId } = await world();
    const paused = await insertTool(t, ownerId, { isLendingEnabled: false });
    const archived = await insertTool(t, ownerId, { archivedAt: Date.now() });
    await t.run((ctx) => ctx.db.delete("tools", toolId));
    for (const id of [paused, archived, toolId]) {
      await expectAppError(
        as("user_borrower").mutation(api.requests.create, request(id, 1, 2)),
        "NOT_FOUND",
      );
    }
  });

  it("refuses dates that overlap an outstanding loan, allows adjacent ones", async () => {
    const { t, as, ownerId, secondId, toolId } = await world();
    await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(5),
      dueDate: dayFromToday(8),
    });
    const asBorrower = as("user_borrower");
    await expectAppError(
      asBorrower.mutation(api.requests.create, request(toolId, 8, 10)),
      "CONFLICT",
    );
    await expectAppError(
      asBorrower.mutation(api.requests.create, request(toolId, 1, 5)),
      "CONFLICT",
    );
    await asBorrower.mutation(api.requests.create, request(toolId, 9, 11));
    await asBorrower.mutation(api.requests.create, request(toolId, 1, 4));
  });

  it("ignores returned and cancelled loans", async () => {
    const { t, as, ownerId, secondId, toolId } = await world();
    for (const status of ["returned", "cancelled"] as const) {
      await insertLoan(t, toolId, ownerId, secondId, {
        startDate: dayFromToday(1),
        dueDate: dayFromToday(3),
        status,
      });
    }
    await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 3),
    );
  });

  it("refuses any new request while the tool is overdue from a loan", async () => {
    const { t, as, ownerId, secondId, toolId } = await world();
    // Stored as "active": overdue is derived from the due date, not the status.
    await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(-5),
      dueDate: dayFromToday(-1),
      status: "active",
    });
    await expectAppError(
      as("user_borrower").mutation(
        api.requests.create,
        request(toolId, 20, 22),
      ),
      "CONFLICT",
    );
  });

  it("refuses the same borrower's overlapping pending request, allows others", async () => {
    const { as, toolId } = await world();
    const asBorrower = as("user_borrower");
    await asBorrower.mutation(api.requests.create, request(toolId, 1, 3));
    await expectAppError(
      asBorrower.mutation(api.requests.create, request(toolId, 3, 5)),
      "CONFLICT",
    );
    // Non-overlapping dates from the same borrower are fine.
    await asBorrower.mutation(api.requests.create, request(toolId, 4, 6));
    // Another borrower may compete for the same dates; the owner chooses.
    await as("user_second").mutation(
      api.requests.create,
      request(toolId, 1, 3),
    );
  });

  it("allows only one of two identical requests sent at once", async () => {
    const { t, as, toolId } = await world();
    const asBorrower = as("user_borrower");
    const results = await Promise.allSettled([
      asBorrower.mutation(api.requests.create, request(toolId, 1, 3)),
      asBorrower.mutation(api.requests.create, request(toolId, 1, 3)),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rows = await t.run((ctx) => ctx.db.query("borrowRequests").take(10));
    expect(rows).toHaveLength(1);
  });

  it("caps pending requests per borrower", async () => {
    const { t, as, ownerId } = await world();
    const asBorrower = as("user_borrower");
    for (let i = 0; i < 10; i++) {
      const tool = await insertTool(t, ownerId, { name: `Tool ${i}` });
      await asBorrower.mutation(api.requests.create, request(tool, 1, 2));
    }
    const eleventh = await insertTool(t, ownerId, { name: "One too many" });
    await expectAppError(
      asBorrower.mutation(api.requests.create, request(eleventh, 1, 2)),
      "CONFLICT",
    );
  });

  it("does not accept client-supplied borrower or owner IDs", async () => {
    const { as, ownerId, toolId } = await world();
    const raw = makeFunctionReference<"mutation", Record<string, unknown>>(
      "requests:create",
    );
    await expect(
      as("user_borrower").mutation(raw, {
        ...request(toolId, 1, 2),
        borrowerId: ownerId,
      }),
    ).rejects.toThrow(/borrowerId/);
    await expect(
      as("user_borrower").mutation(raw, { ...request(toolId, 1, 2), ownerId }),
    ).rejects.toThrow(/ownerId/);
  });
});

describe("requests.cancel", () => {
  it("lets the borrower cancel once; repeats are no-ops", async () => {
    const { t, as, toolId } = await world();
    const asBorrower = as("user_borrower");
    const requestId = await asBorrower.mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await asBorrower.mutation(api.requests.cancel, { requestId });
    await asBorrower.mutation(api.requests.cancel, { requestId });

    expect(
      await t.run((ctx) => ctx.db.get("borrowRequests", requestId)),
    ).toMatchObject({
      status: "cancelled",
      decisionReason: "borrower_cancelled",
    });
    expect(await auditActions(t, "borrowRequest", requestId)).toEqual([
      "request.created",
      "request.cancelled",
    ]);
    expect(await outboxKeys(t)).toEqual(
      [
        `request:${requestId}:request.cancelled`,
        `request:${requestId}:request.created`,
      ].sort(),
    );
  });

  it("refuses the owner and hides the request from strangers", async () => {
    const { as, toolId } = await world();
    const requestId = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await expectAppError(
      as("user_owner").mutation(api.requests.cancel, { requestId }),
      "FORBIDDEN",
    );
    await expectAppError(
      as("user_stranger").mutation(api.requests.cancel, { requestId }),
      "NOT_FOUND",
    );
  });

  it("refuses to cancel a declined request", async () => {
    const { as, toolId } = await world();
    const requestId = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await as("user_owner").mutation(api.requests.decline, { requestId });
    await expectAppError(
      as("user_borrower").mutation(api.requests.cancel, { requestId }),
      "CONFLICT",
    );
  });
});

describe("requests.decline", () => {
  it("lets the owner decline once, with one audit entry and one event", async () => {
    const { t, as, ownerId, toolId } = await world();
    const requestId = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    const asOwner = as("user_owner");
    await asOwner.mutation(api.requests.decline, { requestId });
    await asOwner.mutation(api.requests.decline, { requestId });

    expect(
      await t.run((ctx) => ctx.db.get("borrowRequests", requestId)),
    ).toMatchObject({
      status: "declined",
      decidedById: ownerId,
      decisionReason: "owner_decision",
    });
    expect(await auditActions(t, "borrowRequest", requestId)).toEqual([
      "request.created",
      "request.declined",
    ]);
    expect(
      (await outboxKeys(t)).filter((k) => k.endsWith("request.declined")),
    ).toHaveLength(1);
  });

  it("refuses the borrower and other users", async () => {
    const { as, toolId } = await world();
    const requestId = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await expectAppError(
      as("user_borrower").mutation(api.requests.decline, { requestId }),
      "FORBIDDEN",
    );
    await expectAppError(
      as("user_stranger").mutation(api.requests.decline, { requestId }),
      "NOT_FOUND",
    );
    // Another tool owner gets nothing either.
    await expectAppError(
      as("user_second").mutation(api.requests.decline, { requestId }),
      "NOT_FOUND",
    );
  });
});

describe("request queries", () => {
  it("mine shows only the caller's requests, without owner identity", async () => {
    const { as, toolId } = await world();
    await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await as("user_second").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );

    const mine = await as("user_borrower").query(api.requests.mine, page);
    expect(mine.page).toHaveLength(1);
    expect(mine.page[0]?.tool).toMatchObject({
      name: "Cordless drill",
      isAvailable: true,
    });
    expect(JSON.stringify(mine.page[0])).not.toMatch(/ownerId|Olu Owner/);
    expect(
      (await as("user_stranger").query(api.requests.mine, page)).page,
    ).toEqual([]);
  });

  it("incoming shows requests for the caller's tools with the borrower's name only", async () => {
    const { t, as, ownerId, secondId, toolId } = await world();
    const first = await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    await as("user_second").mutation(
      api.requests.create,
      request(toolId, 5, 6),
    );
    await as("user_owner").mutation(api.requests.decline, { requestId: first });
    await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(6),
      dueDate: dayFromToday(7),
    });

    const all = await as("user_owner").query(api.requests.incoming, page);
    // insertLoan also records the loan's approved request, so there are three.
    expect(all.page.map((r) => `${r.borrowerName}:${r.status}`).sort()).toEqual(
      [
        "Bimpe Borrower:declined",
        "Sade Second:approved",
        "Sade Second:pending",
      ],
    );
    expect(JSON.stringify(all.page)).not.toMatch(
      /bimpe@example\.com|borrowerId/,
    );

    const pending = await as("user_owner").query(api.requests.incoming, {
      ...page,
      status: "pending",
    });
    expect(pending.page).toHaveLength(1);
    expect(pending.page[0]).toMatchObject({
      borrowerName: "Sade Second",
      clashesWithLoan: true,
    });

    expect(
      (await as("user_borrower").query(api.requests.incoming, page)).page,
    ).toEqual([]);
  });
});

describe("tools.getForRequest", () => {
  it("shows booked ranges and the caller's own pending ranges", async () => {
    const { t, as, ownerId, secondId, toolId } = await world();
    await insertLoan(t, toolId, ownerId, secondId, {
      startDate: dayFromToday(10),
      dueDate: dayFromToday(12),
    });
    await as("user_borrower").mutation(
      api.requests.create,
      request(toolId, 1, 2),
    );
    const view = await as("user_borrower").query(api.tools.getForRequest, {
      toolId,
    });
    expect(view.bookedRanges).toEqual([
      { start: dayFromToday(10), end: dayFromToday(12) },
    ]);
    expect(view.myPendingRanges).toEqual([
      { start: dayFromToday(1), end: dayFromToday(2) },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/borrowerId|ownerId/);
  });

  it("hides paused tools", async () => {
    const { t, as, ownerId } = await world();
    const paused = await insertTool(t, ownerId, { isLendingEnabled: false });
    await expectAppError(
      as("user_borrower").query(api.tools.getForRequest, { toolId: paused }),
      "NOT_FOUND",
    );
  });
});
