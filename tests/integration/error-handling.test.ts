import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { DEFAULT_TIME_ZONE } from "../../convex/lib/config";
import { addDays, calendarDateIn } from "../../convex/lib/dates";
import { signedHeaders } from "../../convex/lib/hmac";
import { MAX_ATTEMPTS, MAX_MANUAL_RETRIES } from "../../convex/lib/retryPolicy";
import {
  auditActions,
  expectAppError,
  identityFor,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

const INBOUND = "i".repeat(64);
const page = { paginationOpts: { numItems: 20, cursor: null } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-03-15T09:00:00Z"));
  process.env.N8N_INBOUND_SECRET = INBOUND;
  process.env.N8N_OUTBOUND_SECRET = "o".repeat(64);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.N8N_INBOUND_SECRET;
  delete process.env.N8N_OUTBOUND_SECRET;
  delete process.env.N8N_REQUEST_WEBHOOK_URL;
});

async function world() {
  const t = newTest();
  await insertUser(t, "user_admin", { role: "admin", name: "Ada Admin" });
  await insertUser(t, "user_member");
  const asAdmin = t.withIdentity(identityFor("user_admin"));
  return { t, asAdmin };
}

async function insertEvent(
  t: TestConvex,
  overrides: Partial<{
    key: string;
    type: "request.created" | "loan.overdue_reminder";
    status: "failed" | "pending" | "completed";
    attempts: number;
    manualRetries: number;
  }> = {},
): Promise<Id<"automationEvents">> {
  return await t.run((ctx) =>
    ctx.db.insert("automationEvents", {
      key: "request:fixture0000000001:request.created",
      type: "request.created",
      status: "failed",
      attempts: MAX_ATTEMPTS,
      lastErrorCode: "n8n_http_503",
      createdAt: 0,
      updatedAt: 0,
      nextAttemptAt: 0,
      ...overrides,
    }),
  );
}

async function postError(t: TestConvex, payload: unknown, secret = INBOUND) {
  const body = JSON.stringify(payload);
  return await t.fetch("/automation/error", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(await signedHeaders(secret, body)),
    },
    body,
  });
}

const report = {
  workflow: "lendloop-request-notification",
  executionId: "1234",
  node: "Claim event",
  errorCode: "node_failed",
  mode: "webhook",
  message:
    "Request failed for bimpe@example.com with v1=" +
    "a".repeat(64) +
    " and Bearer abc.def; key sk_test_ABCDEF123456",
};

describe("POST /automation/error (failed executions are recorded)", () => {
  it("stores a sanitised record once per execution", async () => {
    const { t } = await world();
    expect(await (await postError(t, report)).json()).toEqual({
      recorded: true,
    });
    // n8n retrying the error workflow reports the same execution again.
    expect(await (await postError(t, report)).json()).toEqual({
      recorded: false,
    });

    const rows = await t.run((ctx) => ctx.db.query("workflowErrors").take(10));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workflow: "lendloop-request-notification",
      executionId: "1234",
      node: "Claim event",
      errorCode: "node_failed",
      mode: "webhook",
    });
    const message = rows[0]?.message ?? "";
    expect(message).not.toMatch(
      /bimpe@example\.com|a{64}|abc\.def|sk_test_ABCDEF123456/,
    );
    expect(message).toMatch(
      /\[redacted-email\].*v1=\[redacted\].*Bearer \[redacted\].*\[redacted-key\]/,
    );
  });

  it("refuses unsigned and malformed reports", async () => {
    const { t } = await world();
    expect((await postError(t, report, "o".repeat(64))).status).toBe(401);
    expect(
      (await postError(t, { ...report, errorCode: "Not A Code" })).status,
    ).toBe(400);
    expect(
      (await postError(t, { ...report, executionId: "../../x" })).status,
    ).toBe(400);
    expect(
      (await postError(t, { ...report, message: "x".repeat(2001) })).status,
    ).toBe(400);
    expect(
      await t.run((ctx) => ctx.db.query("workflowErrors").take(10)),
    ).toEqual([]);
  });
});

describe("admin.retryEvent (bounded, audited recovery)", () => {
  it("puts a failed event back on the schedule with fresh attempts", async () => {
    const { t, asAdmin } = await world();
    const eventId = await insertEvent(t);
    await asAdmin.mutation(api.admin.retryEvent, { eventId });

    const event = await t.run((ctx) => ctx.db.get("automationEvents", eventId));
    expect(event).toMatchObject({
      status: "pending",
      attempts: 0,
      manualRetries: 1,
    });
    expect(event).not.toHaveProperty("lastErrorCode");
    expect(await auditActions(t, "automationEvent", eventId)).toEqual([
      "automation.event_retried",
    ]);
    // The dispatcher can lease it again straight away.
    expect(
      (await t.mutation(internal.automation.leaseDueEvents, {})).map(
        (e) => e.eventId,
      ),
    ).toEqual([eventId]);
  });

  it(`stops after ${MAX_MANUAL_RETRIES} manual retries, bounding total attempts`, async () => {
    const { t, asAdmin } = await world();
    const eventId = await insertEvent(t);
    stubFailingWebhook();

    for (let retry = 1; retry <= MAX_MANUAL_RETRIES; retry++) {
      await asAdmin.mutation(api.admin.retryEvent, { eventId });
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        await t.action(internal.automation.dispatch, {});
        vi.setSystemTime(new Date(Date.now() + 2 * 60 * 60 * 1000));
      }
      expect(
        (await t.run((ctx) => ctx.db.get("automationEvents", eventId)))?.status,
      ).toBe("failed");
    }
    await expectAppError(
      asAdmin.mutation(api.admin.retryEvent, { eventId }),
      "CONFLICT",
    );
    expect(
      (await t.run((ctx) => ctx.db.get("automationEvents", eventId)))
        ?.manualRetries,
    ).toBe(MAX_MANUAL_RETRIES);
    expect(webhookCalls()).toBe(MAX_MANUAL_RETRIES * MAX_ATTEMPTS);
  });

  it("only retries failed events", async () => {
    const { t, asAdmin } = await world();
    for (const status of ["pending", "completed"] as const) {
      const eventId = await insertEvent(t, {
        status,
        key: `request:fixture${status}00:request.created`,
      });
      await expectAppError(
        asAdmin.mutation(api.admin.retryEvent, { eventId }),
        "CONFLICT",
      );
    }
  });

  it("retries a reminder only on its own day", async () => {
    const { t, asAdmin } = await world();
    const today = calendarDateIn(DEFAULT_TIME_ZONE, Date.now());
    const stale = await insertEvent(t, {
      type: "loan.overdue_reminder",
      key: `loan:fixtureloan:overdue:${addDays(today, -1)}`,
    });
    await expectAppError(
      asAdmin.mutation(api.admin.retryEvent, { eventId: stale }),
      "CONFLICT",
    );
    const current = await insertEvent(t, {
      type: "loan.overdue_reminder",
      key: `loan:fixtureloan:overdue:${today}`,
    });
    await asAdmin.mutation(api.admin.retryEvent, { eventId: current });
    expect(
      (await t.run((ctx) => ctx.db.get("automationEvents", current)))?.status,
    ).toBe("pending");
  });

  it("is refused to normal users", async () => {
    const { t } = await world();
    const eventId = await insertEvent(t);
    await expectAppError(
      t
        .withIdentity(identityFor("user_member"))
        .mutation(api.admin.retryEvent, { eventId }),
      "FORBIDDEN",
    );
  });
});

describe("workflow errors and the automation summary", () => {
  it("resolves an error once, audited, and filters resolved from unresolved", async () => {
    const { t, asAdmin } = await world();
    await postError(t, report);
    await postError(t, { ...report, executionId: "5678" });
    const unresolved = await asAdmin.query(api.admin.listWorkflowErrors, {
      ...page,
      resolved: false,
    });
    expect(unresolved.page).toHaveLength(2);

    const errorId = unresolved.page[0]!._id;
    await asAdmin.mutation(api.admin.resolveWorkflowError, { errorId });
    await asAdmin.mutation(api.admin.resolveWorkflowError, { errorId });
    expect(await auditActions(t, "workflowError", errorId)).toEqual([
      "automation.error_resolved",
    ]);

    const resolved = await asAdmin.query(api.admin.listWorkflowErrors, {
      ...page,
      resolved: true,
    });
    expect(resolved.page.map((e) => e._id)).toEqual([errorId]);
    expect(resolved.page[0]).toMatchObject({ resolvedByName: "Ada Admin" });
    expect(
      (
        await asAdmin.query(api.admin.listWorkflowErrors, {
          ...page,
          resolved: false,
        })
      ).page,
    ).toHaveLength(1);
  });

  it("counts live and failed events and unresolved errors", async () => {
    const { t, asAdmin } = await world();
    await insertEvent(t, { key: "request:fixturea000000001:request.created" });
    await insertEvent(t, {
      key: "request:fixtureb000000001:request.created",
      status: "pending",
    });
    await postError(t, report);
    expect(await asAdmin.query(api.admin.automationSummary, {})).toEqual({
      pending: 1,
      dispatching: 0,
      claimed: 0,
      failed: 1,
      unresolvedErrors: 1,
    });
    const failed = await asAdmin.query(api.admin.listAutomationEvents, {
      ...page,
      status: "failed",
    });
    expect(failed.page).toHaveLength(1);
    expect(Object.keys(failed.page[0]!).sort()).toEqual(
      [
        "_id",
        "attempts",
        "createdAt",
        "key",
        "lastErrorCode",
        "manualRetries",
        "nextAttemptAt",
        "status",
        "type",
        "updatedAt",
      ].sort(),
    );
  });
});

// A webhook that always answers 503, counting calls.
let calls = 0;
function stubFailingWebhook() {
  calls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls += 1;
      return new Response("", { status: 503 });
    }),
  );
  process.env.N8N_REQUEST_WEBHOOK_URL = "http://n8n.test/webhook";
}
function webhookCalls() {
  return calls;
}
