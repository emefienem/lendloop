import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { REQUEST_LIMITS } from "../../convex/lib/requestRules";
import {
  dayFromToday,
  expectAppError,
  identityFor,
  insertLoan,
  insertTool,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

// Abuse limits on request creation, and the page-size cap every paginated
// query applies, so one caller can't force unbounded reads.

const MAX_PAGE_SIZE = 50;
const huge = { paginationOpts: { numItems: 500, cursor: null } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-15T09:00:00Z"));
});
afterEach(() => vi.useRealTimers());

async function world() {
  const t = newTest();
  const ownerId = await insertUser(t, "user_owner", { role: "admin" });
  const borrowerId = await insertUser(t, "user_borrower");
  const toolIds: Id<"tools">[] = [];
  for (let i = 0; i < REQUEST_LIMITS.pendingPerBorrower + 1; i++) {
    toolIds.push(await insertTool(t, ownerId, { name: `Tool ${i}` }));
  }
  const asBorrower = t.withIdentity(identityFor("user_borrower"));
  const asOwner = t.withIdentity(identityFor("user_owner"));
  return { t, ownerId, borrowerId, toolIds, asBorrower, asOwner };
}

function requestFor(toolId: Id<"tools">) {
  return { toolId, startDate: dayFromToday(3), endDate: dayFromToday(4) };
}

async function insertRequests(
  t: TestConvex,
  n: number,
  fields: {
    toolId: Id<"tools">;
    ownerId: Id<"users">;
    borrowerId: Id<"users">;
    status: "pending" | "cancelled";
  },
) {
  await t.run(async (ctx) => {
    for (let i = 0; i < n; i++) {
      await ctx.db.insert("borrowRequests", {
        ...fields,
        startDate: dayFromToday(10 + i * 2),
        endDate: dayFromToday(11 + i * 2),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
  });
}

describe("request creation limits", () => {
  it(`allows ${REQUEST_LIMITS.pendingPerBorrower} pending requests and refuses the next`, async () => {
    const { t, toolIds, asBorrower } = await world();
    const ids: Id<"borrowRequests">[] = [];
    for (let i = 0; i < REQUEST_LIMITS.pendingPerBorrower; i++) {
      ids.push(
        await asBorrower.mutation(api.requests.create, requestFor(toolIds[i]!)),
      );
    }
    const last = toolIds[REQUEST_LIMITS.pendingPerBorrower]!;
    await expectAppError(
      asBorrower.mutation(api.requests.create, requestFor(last)),
      "CONFLICT",
    );
    expect(
      await t.run((ctx) => ctx.db.query("borrowRequests").take(100)),
    ).toHaveLength(REQUEST_LIMITS.pendingPerBorrower);

    // Cancelling one frees a slot.
    await asBorrower.mutation(api.requests.cancel, { requestId: ids[0]! });
    await asBorrower.mutation(api.requests.create, requestFor(last));
  });

  it(`refuses more than ${REQUEST_LIMITS.createdPerHour} requests in a rolling hour`, async () => {
    const { t, ownerId, borrowerId, toolIds, asBorrower } = await world();
    // Created and cancelled within the hour, so only the hourly limit applies.
    await insertRequests(t, REQUEST_LIMITS.createdPerHour, {
      toolId: toolIds[1]!,
      ownerId,
      borrowerId,
      status: "cancelled",
    });
    await expectAppError(
      asBorrower.mutation(api.requests.create, requestFor(toolIds[0]!)),
      "CONFLICT",
    );

    vi.setSystemTime(new Date(Date.now() + 60 * 60 * 1000 + 1));
    await asBorrower.mutation(api.requests.create, requestFor(toolIds[0]!));
  });

  it("counts each borrower separately", async () => {
    const { t, ownerId, borrowerId, toolIds } = await world();
    await insertRequests(t, REQUEST_LIMITS.pendingPerBorrower, {
      toolId: toolIds[1]!,
      ownerId,
      borrowerId,
      status: "pending",
    });
    await insertUser(t, "user_other");
    await t
      .withIdentity(identityFor("user_other"))
      .mutation(api.requests.create, requestFor(toolIds[0]!));
  });
});

describe(`paginated queries return at most ${MAX_PAGE_SIZE} items`, () => {
  it("requests.mine and requests.incoming", async () => {
    const { t, ownerId, borrowerId, toolIds, asBorrower, asOwner } =
      await world();
    await insertRequests(t, 60, {
      toolId: toolIds[0]!,
      ownerId,
      borrowerId,
      status: "cancelled",
    });
    const mine = await asBorrower.query(api.requests.mine, huge);
    expect(mine.page).toHaveLength(MAX_PAGE_SIZE);
    expect(mine.isDone).toBe(false);
    expect(
      (await asOwner.query(api.requests.incoming, huge)).page,
    ).toHaveLength(MAX_PAGE_SIZE);
  });

  it("loans.history and admin.listLoans", async () => {
    const { t, ownerId, borrowerId, toolIds, asBorrower, asOwner } =
      await world();
    for (let i = 0; i < 60; i++) {
      await insertLoan(t, toolIds[0]!, ownerId, borrowerId, {
        status: "returned",
      });
    }
    expect(
      (await asBorrower.query(api.loans.history, { ...huge, role: "borrower" }))
        .page,
    ).toHaveLength(MAX_PAGE_SIZE);
    expect((await asOwner.query(api.admin.listLoans, huge)).page).toHaveLength(
      MAX_PAGE_SIZE,
    );
  });

  it("admin.listAudit and admin.listUsers", async () => {
    const { t, ownerId, asOwner } = await world();
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("auditLogs", {
          actorId: ownerId,
          action: "user.trust_changed",
          targetType: "user",
          targetId: ownerId,
          createdAt: i,
        });
      }
    });
    for (let i = 0; i < 60; i++) await insertUser(t, `user_extra_${i}`);
    expect((await asOwner.query(api.admin.listAudit, huge)).page).toHaveLength(
      MAX_PAGE_SIZE,
    );
    expect((await asOwner.query(api.admin.listUsers, huge)).page).toHaveLength(
      MAX_PAGE_SIZE,
    );
  });
});
