import { describe, expect, it } from "vitest";
import * as adminModule from "../../convex/admin";
import { api } from "../../convex/_generated/api";
import * as usersModule from "../../convex/users";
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
  publicFunctions,
  type TestConvex,
} from "./setup";

const page = { paginationOpts: { numItems: 20, cursor: null } };

async function world() {
  const t = newTest();
  const adminId = await insertUser(t, "user_admin", {
    role: "admin",
    name: "Ada Admin",
  });
  const ownerId = await insertUser(t, "user_owner", { name: "Olu Owner" });
  const borrowerId = await insertUser(t, "user_borrower", {
    name: "Bimpe Borrower",
  });
  const toolId = await insertTool(t, ownerId, { name: "Cordless drill" });
  const { eventId, errorId } = await t.run(async (ctx) => ({
    eventId: await ctx.db.insert("automationEvents", {
      key: "request:fixture0000000000:request.created",
      type: "request.created",
      status: "failed",
      attempts: 5,
      lastErrorCode: "n8n_http_503",
      createdAt: 0,
      updatedAt: 0,
      nextAttemptAt: 0,
    }),
    errorId: await ctx.db.insert("workflowErrors", {
      workflow: "lendloop-request-notification",
      executionId: "41",
      errorCode: "node_failed",
      createdAt: 0,
    }),
  }));
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  const ids = { userId: ownerId, toolId, eventId, errorId };
  return { t, as, adminId, ownerId, borrowerId, toolId, eventId, errorId, ids };
}

type Call = (
  t: ReturnType<TestConvex["withIdentity"]> | TestConvex,
  ids: {
    userId: Id<"users">;
    toolId: Id<"tools">;
    eventId: Id<"automationEvents">;
    errorId: Id<"workflowErrors">;
  },
) => Promise<unknown>;

// Every admin function, called with valid arguments.
const ADMIN_CALLS: Record<string, Call> = {
  listLoans: (c) => c.query(api.admin.listLoans, page),
  listTools: (c) => c.query(api.admin.listTools, page),
  searchTools: (c) => c.query(api.admin.searchTools, { text: "drill" }),
  removeTool: (c, { toolId }) => c.mutation(api.admin.removeTool, { toolId }),
  listUsers: (c) => c.query(api.admin.listUsers, page),
  setTrusted: (c, { userId }) =>
    c.mutation(api.admin.setTrusted, { userId, trusted: true }),
  listAudit: (c) => c.query(api.admin.listAudit, page),
  automationSummary: (c) => c.query(api.admin.automationSummary, {}),
  listAutomationEvents: (c) =>
    c.query(api.admin.listAutomationEvents, { ...page, status: "failed" }),
  retryEvent: (c, { eventId }) => c.mutation(api.admin.retryEvent, { eventId }),
  listWorkflowErrors: (c) =>
    c.query(api.admin.listWorkflowErrors, { ...page, resolved: false }),
  resolveWorkflowError: (c, { errorId }) =>
    c.mutation(api.admin.resolveWorkflowError, { errorId }),
};

describe("admin authorization", () => {
  it("covers every function exported by convex/admin.ts", () => {
    expect(publicFunctions(adminModule)).toEqual(
      Object.keys(ADMIN_CALLS).sort(),
    );
  });

  it.each(Object.entries(ADMIN_CALLS))(
    "%s refuses anonymous callers",
    async (_name, call) => {
      const { t, ids } = await world();
      await expectAppError(call(t, ids), "UNAUTHENTICATED");
    },
  );

  it.each(Object.entries(ADMIN_CALLS))(
    "%s refuses normal users",
    async (_name, call) => {
      const { t, as, ownerId, toolId, eventId, errorId, ids } = await world();
      // Including the tool's owner, acting on their own tool and themselves.
      await expectAppError(call(as("user_owner"), ids), "FORBIDDEN");
      // Nothing changed.
      expect(
        await t.run((ctx) => ctx.db.get("tools", toolId)),
      ).not.toHaveProperty("archivedAt");
      expect(
        (await t.run((ctx) => ctx.db.get("users", ownerId)))?.isTrusted,
      ).toBe(false);
      expect(
        (await t.run((ctx) => ctx.db.get("automationEvents", eventId)))?.status,
      ).toBe("failed");
      expect(
        await t.run((ctx) => ctx.db.get("workflowErrors", errorId)),
      ).not.toHaveProperty("resolvedAt");
    },
  );

  it.each(Object.entries(ADMIN_CALLS))(
    "%s works for admins",
    async (_name, call) => {
      const { as, ids } = await world();
      await call(as("user_admin"), ids);
    },
  );
});

describe("admin.removeTool", () => {
  it("archives the listing and declines pending requests with audit and notification each", async () => {
    const { t, as, adminId, ownerId, borrowerId, toolId } = await world();
    const requestIds = await t.run(async (ctx) =>
      Promise.all(
        [1, 5].map((offset) =>
          ctx.db.insert("borrowRequests", {
            toolId,
            ownerId,
            borrowerId,
            startDate: dayFromToday(offset),
            endDate: dayFromToday(offset + 1),
            status: "pending",
            createdAt: 0,
            updatedAt: 0,
          }),
        ),
      ),
    );

    await as("user_admin").mutation(api.admin.removeTool, { toolId });

    expect(await t.run((ctx) => ctx.db.get("tools", toolId))).toMatchObject({
      archivedReason: "admin_removed",
      archivedById: adminId,
    });
    for (const id of requestIds) {
      expect(
        await t.run((ctx) => ctx.db.get("borrowRequests", id)),
      ).toMatchObject({
        status: "declined",
        decisionReason: "tool_removed",
        decidedById: adminId,
      });
      expect(await auditActions(t, "borrowRequest", id)).toEqual([
        "request.declined",
      ]);
    }
    const events = (
      await t.run((ctx) => ctx.db.query("automationEvents").take(10))
    ).filter((e) => e.requestId !== undefined); // ignore the world() fixture
    expect(events.map((e) => e.key).sort()).toEqual(
      requestIds.map((id) => `request:${id}:request.declined`).sort(),
    );
    expect(await auditActions(t, "tool", toolId)).toEqual([
      "tool.admin_removed",
    ]);
  });

  it("hides the listing from the public and members but keeps it in admin search", async () => {
    const { as, t, toolId } = await world();
    await as("user_admin").mutation(api.admin.removeTool, { toolId });

    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
    expect(
      (await as("user_borrower").query(api.tools.browse, page)).page,
    ).toEqual([]);
    await expectAppError(
      as("user_borrower").query(api.tools.getForRequest, { toolId }),
      "NOT_FOUND",
    );

    const found = await as("user_admin").query(api.admin.searchTools, {
      text: "drill",
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      _id: toolId,
      archivedReason: "admin_removed",
    });
  });

  it("is a no-op when repeated", async () => {
    const { t, as, toolId } = await world();
    await as("user_admin").mutation(api.admin.removeTool, { toolId });
    await as("user_admin").mutation(api.admin.removeTool, { toolId });
    expect(await auditActions(t, "tool", toolId)).toEqual([
      "tool.admin_removed",
    ]);
  });

  it("is refused while the tool is on loan", async () => {
    const { t, as, ownerId, borrowerId, toolId } = await world();
    await insertLoan(t, toolId, ownerId, borrowerId, {
      startDate: dayFromToday(0),
      dueDate: dayFromToday(2),
    });
    await expectAppError(
      as("user_admin").mutation(api.admin.removeTool, { toolId }),
      "CONFLICT",
    );
    expect(
      await t.run((ctx) => ctx.db.get("tools", toolId)),
    ).not.toHaveProperty("archivedAt");
  });

  it("keeps loan history after removal", async () => {
    const { t, as, ownerId, borrowerId, toolId } = await world();
    const loanId = await insertLoan(t, toolId, ownerId, borrowerId, {
      status: "returned",
    });
    await as("user_admin").mutation(api.admin.removeTool, { toolId });
    const loan = await as("user_owner").query(api.loans.get, { loanId });
    expect(loan.tool.name).toBe("Cordless drill");
  });
});

describe("admin.setTrusted", () => {
  it("changes trust, audits once, and shows the badge to members", async () => {
    const { t, as, ownerId } = await world();
    const asAdmin = as("user_admin");
    await asAdmin.mutation(api.admin.setTrusted, {
      userId: ownerId,
      trusted: true,
    });
    await asAdmin.mutation(api.admin.setTrusted, {
      userId: ownerId,
      trusted: true,
    });

    expect(
      (await t.run((ctx) => ctx.db.get("users", ownerId)))?.isTrusted,
    ).toBe(true);
    expect(await auditActions(t, "user", ownerId)).toEqual([
      "user.trust_changed",
    ]);
    const browse = await as("user_borrower").query(api.tools.browse, page);
    expect(browse.page[0]?.ownerIsTrusted).toBe(true);

    await asAdmin.mutation(api.admin.setTrusted, {
      userId: ownerId,
      trusted: false,
    });
    expect(await auditActions(t, "user", ownerId)).toEqual([
      "user.trust_changed",
      "user.trust_changed",
    ]);
  });

  it("never changes role", async () => {
    const { t, as, ownerId } = await world();
    await as("user_admin").mutation(api.admin.setTrusted, {
      userId: ownerId,
      trusted: true,
    });
    expect((await t.run((ctx) => ctx.db.get("users", ownerId)))?.role).toBe(
      "user",
    );
  });

  it("users have no way to change their own trust or role", () => {
    // The only public functions that patch users are users.ensure (no args)
    // and admin.setTrusted (admin only); role changes are internal only.
    expect(publicFunctions(usersModule)).toEqual(["ensure", "me"]);
  });
});

describe("admin read views", () => {
  it("listLoans shows every loan with both names and filters by status", async () => {
    const { t, as, ownerId, borrowerId, toolId } = await world();
    await insertLoan(t, toolId, ownerId, borrowerId, { status: "returned" });
    await insertLoan(t, toolId, ownerId, borrowerId, {
      startDate: dayFromToday(1),
      dueDate: dayFromToday(2),
    });
    const all = await as("user_admin").query(api.admin.listLoans, page);
    expect(all.page).toHaveLength(2);
    expect(all.page[0]).toMatchObject({
      lenderName: "Olu Owner",
      borrowerName: "Bimpe Borrower",
    });
    const returned = await as("user_admin").query(api.admin.listLoans, {
      ...page,
      status: "returned",
    });
    expect(returned.page.map((l) => l.status)).toEqual(["returned"]);
  });

  it("listUsers counts live listings and listAudit names actors", async () => {
    const { t, as, ownerId } = await world();
    await insertTool(t, ownerId, { name: "Gone", archivedAt: Date.now() });
    await as("user_admin").mutation(api.admin.setTrusted, {
      userId: ownerId,
      trusted: true,
    });

    const users = await as("user_admin").query(api.admin.listUsers, page);
    expect(users.page.find((u) => u._id === ownerId)).toMatchObject({
      liveListings: 1,
      isTrusted: true,
    });

    const audit = await as("user_admin").query(api.admin.listAudit, page);
    expect(audit.page[0]).toMatchObject({
      action: "user.trust_changed",
      actorName: "Ada Admin",
    });
  });

  it("searchTools ignores blank input", async () => {
    const { as } = await world();
    expect(
      await as("user_admin").query(api.admin.searchTools, { text: "   " }),
    ).toEqual([]);
  });
});
