import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import {
  signedHeaders,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from "../../convex/lib/hmac";
import {
  CLAIM_LEASE_MS,
  DISPATCH_LEASE_MS,
  MAX_ATTEMPTS,
} from "../../convex/lib/retryPolicy";
import {
  dayFromToday,
  identityFor,
  insertTool,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

const OUTBOUND = "o".repeat(64);
const INBOUND = "i".repeat(64);
const WEBHOOK = "http://n8n.test/webhook/lendloop-request-notification";

// Fake only Date, so leases can be expired on demand while convex-test's
// own timers keep working.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T10:00:00Z"));
  process.env.N8N_OUTBOUND_SECRET = OUTBOUND;
  process.env.N8N_INBOUND_SECRET = INBOUND;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete process.env.N8N_OUTBOUND_SECRET;
  delete process.env.N8N_INBOUND_SECRET;
  delete process.env.N8N_REQUEST_WEBHOOK_URL;
});

/** convex-test stamps writes up to a few ms after the test clock. */
function expectNear(actual: number | undefined, expected: number) {
  expect(actual).toBeGreaterThanOrEqual(expected);
  expect(actual).toBeLessThanOrEqual(expected + 5);
}

function advance(ms: number) {
  vi.setSystemTime(new Date(Date.now() + ms));
}

async function world() {
  const t = newTest();
  const ownerId = await insertUser(t, "user_owner", {
    name: "Olu Owner",
    email: "olu@example.com",
  });
  await insertUser(t, "user_borrower", {
    name: "Bimpe Borrower",
    email: "bimpe@example.com",
  });
  const toolId = await insertTool(t, ownerId, { name: "Cordless drill" });
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  // Created with no webhook configured, so nothing is scheduled.
  const requestId = await as("user_borrower").mutation(api.requests.create, {
    toolId,
    startDate: dayFromToday(1),
    endDate: dayFromToday(3),
  });
  const key = `request:${requestId}:request.created`;
  return { t, as, toolId, requestId, key };
}

async function event(t: TestConvex, key: string) {
  const row = await t.run((ctx) =>
    ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("key", key))
      .unique(),
  );
  if (row === null) throw new Error(`no event ${key}`);
  return row;
}

async function mockCount(t: TestConvex) {
  return (await t.run((ctx) => ctx.db.query("mockNotifications").take(50)))
    .length;
}

function stubFetch(respond: () => Promise<Response> | Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return await respond();
    }),
  );
  process.env.N8N_REQUEST_WEBHOOK_URL = WEBHOOK;
  return calls;
}

const claim = (t: TestConvex, key: string, executionId = "exec-a") =>
  t.mutation(internal.automation.claimEvent, {
    key,
    type: "request.created",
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
    type: "request.created",
    claimToken,
    executionId: "exec-a",
    outcome,
    ...extra,
  });

async function claimedToken(t: TestConvex, key: string, executionId?: string) {
  const result = await claim(t, key, executionId);
  if (!result.claimed) throw new Error(`claim refused: ${result.reason}`);
  return result;
}

describe("dispatcher", () => {
  it("posts a signed webhook carrying only the event key and type", async () => {
    const { t, key } = await world();
    const calls = stubFetch(() => new Response("{}", { status: 200 }));

    expect(await t.action(internal.automation.dispatch, {})).toEqual({
      sent: 1,
      failed: 0,
    });

    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(WEBHOOK);
    const body = init.body as string;
    expect(Object.keys(JSON.parse(body)).sort()).toEqual([
      "key",
      "sentAt",
      "type",
    ]);
    expect(body).not.toMatch(/@example\.com|Bimpe|Olu|drill/);
    const headers = init.headers as Record<string, string>;
    expect(
      await verifySignature({
        secret: OUTBOUND,
        rawBody: body,
        timestamp: headers[TIMESTAMP_HEADER] ?? null,
        signature: headers[SIGNATURE_HEADER] ?? null,
      }),
    ).toEqual({ ok: true });

    const leased = await event(t, key);
    expect(leased).toMatchObject({ status: "dispatching", attempts: 1 });
    expectNear(leased.leaseUntil, Date.now() + DISPATCH_LEASE_MS);
  });

  it("keeps the event and retries later when n8n is unreachable", async () => {
    const { t, key, requestId } = await world();
    stubFetch(() => Promise.reject(new TypeError("connect ECONNREFUSED")));

    expect(await t.action(internal.automation.dispatch, {})).toEqual({
      sent: 0,
      failed: 1,
    });
    const retrying = await event(t, key);
    expect(retrying).toMatchObject({
      status: "pending",
      attempts: 1,
      lastErrorCode: "n8n_unreachable",
    });
    expectNear(retrying.nextAttemptAt, Date.now() + 60_000);
    expect(await event(t, key)).not.toHaveProperty("leaseUntil");
    // The borrowing workflow is unaffected.
    expect(
      (await t.run((ctx) => ctx.db.get("borrowRequests", requestId)))?.status,
    ).toBe("pending");

    // Not retried before the backoff, retried after it.
    expect((await t.action(internal.automation.dispatch, {})).failed).toBe(0);
    advance(60_000 + 1_000);
    expect((await t.action(internal.automation.dispatch, {})).failed).toBe(1);
    expect((await event(t, key)).attempts).toBe(2);
  });

  it(`gives up after ${MAX_ATTEMPTS} attempts and stops retrying`, async () => {
    const { t, key } = await world();
    stubFetch(() => new Response("", { status: 503 }));
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await t.action(internal.automation.dispatch, {});
      advance(2 * 60 * 60_000);
    }
    expect(await event(t, key)).toMatchObject({
      status: "failed",
      attempts: MAX_ATTEMPTS,
      lastErrorCode: "n8n_http_503",
    });
    expect(await t.action(internal.automation.dispatch, {})).toEqual({
      sent: 0,
      failed: 0,
    });
  });

  it("does not retry a rejected signature automatically", async () => {
    const { t, key } = await world();
    stubFetch(() => new Response("", { status: 401 }));
    await t.action(internal.automation.dispatch, {});
    expect(await event(t, key)).toMatchObject({
      status: "failed",
      attempts: 1,
      lastErrorCode: "n8n_rejected_signature",
    });
  });

  it("recovers an event whose dispatch lease expired without a claim", async () => {
    const { t, key } = await world();
    stubFetch(() => new Response("{}", { status: 200 }));
    await t.action(internal.automation.dispatch, {});
    advance(DISPATCH_LEASE_MS + 1_000);

    await t.mutation(internal.automation.leaseDueEvents, {});
    expect(await event(t, key)).toMatchObject({
      status: "pending",
      lastErrorCode: "lease_expired",
    });
  });

  it("running twice creates no extra events and sends each event once", async () => {
    const { t } = await world();
    const calls = stubFetch(() => new Response("{}", { status: 200 }));
    await t.action(internal.automation.dispatch, {});
    await t.action(internal.automation.dispatch, {});
    expect(calls).toHaveLength(1);
    const rows = await t.run((ctx) =>
      ctx.db.query("automationEvents").take(10),
    );
    expect(rows).toHaveLength(1);
  });

  it("leaves overdue reminders to their own workflow", async () => {
    const { t } = await world();
    await t.run((ctx) =>
      ctx.db.insert("automationEvents", {
        key: "loan:abc:overdue:2027-01-01",
        type: "loan.overdue_reminder",
        status: "pending",
        attempts: 0,
        createdAt: 0,
        updatedAt: 0,
        nextAttemptAt: 0,
      }),
    );
    const calls = stubFetch(() => new Response("{}", { status: 200 }));
    await t.action(internal.automation.dispatch, {});
    expect(calls.map((c) => JSON.parse(c.init.body as string).type)).toEqual([
      "request.created",
    ]);
  });
});

describe("claims and results (the idempotency ledger)", () => {
  it("claims once, builds content in Convex, and records one notification", async () => {
    const { t, key } = await world();
    const claimed = await claimedToken(t, key);
    expect(claimed.notification).toMatchObject({
      channel: "mock",
      recipient: { name: "Olu Owner", email: "olu@example.com" },
    });
    expect(claimed.notification.text).toMatch(
      /Bimpe Borrower asked to borrow your Cordless drill/,
    );
    const claimedRow = await event(t, key);
    expect(claimedRow).toMatchObject({
      status: "claimed",
      executionId: "exec-a",
    });
    expectNear(claimedRow.leaseUntil, Date.now() + CLAIM_LEASE_MS);

    expect(await report(t, key, claimed.claimToken)).toEqual({
      recorded: true,
      status: "completed",
    });
    expect(await event(t, key)).toMatchObject({ status: "completed" });
    expect(await mockCount(t)).toBe(1);
  });

  it("refuses duplicate claims and replayed results", async () => {
    const { t, key } = await world();
    const claimed = await claimedToken(t, key);
    // A second delivery of the same event while the first is in progress.
    expect(await claim(t, key, "exec-b")).toEqual({
      claimed: false,
      reason: "in_progress",
    });
    await report(t, key, claimed.claimToken);
    // Replays after completion.
    expect(await claim(t, key, "exec-c")).toEqual({
      claimed: false,
      reason: "already_completed",
    });
    expect(await report(t, key, claimed.claimToken)).toEqual({
      recorded: false,
      reason: "not_claimed",
    });
    expect(await mockCount(t)).toBe(1);
  });

  it("records at most one notification per event even if an event is re-run", async () => {
    const { t, key } = await world();
    const first = await claimedToken(t, key);
    await report(t, key, first.claimToken);
    // Defence in depth: simulate a completed event being forced back to
    // "claimed" (for example by a faulty manual reset) and reported again.
    const eventId = (await event(t, key))._id;
    await t.run((ctx) =>
      ctx.db.patch("automationEvents", eventId, {
        status: "claimed",
        claimToken: "00000000-0000-4000-8000-000000000000",
        leaseUntil: Date.now() + 60_000,
      }),
    );
    expect(
      await report(t, key, "00000000-0000-4000-8000-000000000000"),
    ).toMatchObject({ recorded: true });
    expect(await mockCount(t)).toBe(1);
  });

  it("rejects a worker whose lease expired, even after someone else claims", async () => {
    const { t, key } = await world();
    const first = await claimedToken(t, key, "exec-a");
    advance(CLAIM_LEASE_MS + 1_000);
    // Expired but not yet reclaimed.
    expect(await report(t, key, first.claimToken)).toEqual({
      recorded: false,
      reason: "lease_expired",
    });
    const second = await claimedToken(t, key, "exec-b");
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(await report(t, key, first.claimToken)).toEqual({
      recorded: false,
      reason: "stale_claim",
    });
    expect(await report(t, key, second.claimToken)).toMatchObject({
      recorded: true,
    });
    expect(await mockCount(t)).toBe(1);
  });

  it("recovers an abandoned claim back to pending", async () => {
    const { t, key } = await world();
    await claimedToken(t, key);
    advance(CLAIM_LEASE_MS + 1_000);
    await t.mutation(internal.automation.leaseDueEvents, {});
    expect(await event(t, key)).toMatchObject({
      status: "pending",
      lastErrorCode: "lease_expired",
    });
    expect(await event(t, key)).not.toHaveProperty("claimToken");
  });

  it("cancels an event whose request has moved on before the claim", async () => {
    const { t, as, key, requestId } = await world();
    await as("user_borrower").mutation(api.requests.cancel, { requestId });
    expect(await claim(t, key)).toEqual({
      claimed: false,
      reason: "no_longer_applicable",
    });
    expect((await event(t, key)).status).toBe("cancelled");
  });

  it("drops an approval notice when the loan is cancelled after the claim", async () => {
    const { t, as, requestId } = await world();
    await as("user_owner").mutation(api.requests.approve, { requestId });
    const key = `request:${requestId}:request.approved`;
    const claimed = await t.mutation(internal.automation.claimEvent, {
      key,
      type: "request.approved",
      executionId: "exec-a",
    });
    if (!claimed.claimed) throw new Error("expected claim");
    await as("user_borrower").mutation(api.requests.cancel, { requestId });

    expect(
      await t.mutation(internal.automation.recordResult, {
        key,
        type: "request.approved",
        claimToken: claimed.claimToken,
        executionId: "exec-a",
        outcome: "sent",
      }),
    ).toEqual({ recorded: false, reason: "not_claimed" });
    expect(await mockCount(t)).toBe(0);
  });

  it("puts a retryable send failure back on the schedule and fails a permanent one", async () => {
    const { t, key } = await world();
    const first = await claimedToken(t, key);
    expect(
      await report(t, key, first.claimToken, "failed", {
        errorCode: "smtp_timeout",
        retryable: true,
      }),
    ).toEqual({ recorded: true, status: "pending" });
    expect(await event(t, key)).toMatchObject({
      lastErrorCode: "smtp_timeout",
    });

    const second = await claimedToken(t, key);
    expect(
      await report(t, key, second.claimToken, "failed", {
        errorCode: "invalid_recipient",
        retryable: false,
      }),
    ).toEqual({ recorded: true, status: "failed" });
    expect(await mockCount(t)).toBe(0);
  });

  it("counts claims without a dispatch, so claim/fail loops stop at the limit", async () => {
    const { t, key } = await world();
    // n8n claiming repeatedly on its own (e.g. duplicate webhooks), with a
    // retryable failure each time and no dispatcher involved.
    for (let i = 1; i <= MAX_ATTEMPTS; i++) {
      const claimed = await claimedToken(t, key);
      expect((await event(t, key)).attempts).toBe(i);
      await report(t, key, claimed.claimToken, "failed", {
        errorCode: "smtp_timeout",
        retryable: true,
      });
    }
    expect(await claim(t, key)).toEqual({ claimed: false, reason: "failed" });
    expect(await event(t, key)).toMatchObject({
      status: "failed",
      attempts: MAX_ATTEMPTS,
    });
  });

  it("does not double-count a claim that follows a dispatch", async () => {
    const { t, key } = await world();
    stubFetch(() => new Response("{}", { status: 200 }));
    await t.action(internal.automation.dispatch, {});
    await claimedToken(t, key);
    expect((await event(t, key)).attempts).toBe(1);
  });

  it("rejects mismatched types and unknown events", async () => {
    const { t, key } = await world();
    expect(
      await t.mutation(internal.automation.claimEvent, {
        key,
        type: "request.approved",
        executionId: "x",
      }),
    ).toEqual({ claimed: false, reason: "type_mismatch" });
    expect(await claim(t, "request:doesnotexist00:request.created")).toEqual({
      claimed: false,
      reason: "not_found",
    });
  });
});

describe("signed HTTP callbacks", () => {
  async function post(
    t: TestConvex,
    path: string,
    payload: unknown,
    secret = INBOUND,
  ) {
    const body = JSON.stringify(payload);
    const response = await t.fetch(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(await signedHeaders(secret, body)),
      },
      body,
    });
    return {
      status: response.status,
      json: (await response.json()) as Record<string, unknown>,
    };
  }

  it("runs claim then result end to end, and a replayed claim changes nothing", async () => {
    const { t, key } = await world();
    const claimBody = {
      key,
      type: "request.created",
      executionId: "exec-http",
    };

    const claimed = await post(t, "/automation/claim", claimBody);
    expect(claimed.status).toBe(200);
    expect(claimed.json).toMatchObject({ claimed: true });

    // Same signed request again (a replay inside the time window).
    expect((await post(t, "/automation/claim", claimBody)).json).toEqual({
      claimed: false,
      reason: "in_progress",
    });

    const result = await post(t, "/automation/result", {
      ...claimBody,
      claimToken: claimed.json.claimToken,
      outcome: "sent",
    });
    expect(result.json).toEqual({ recorded: true, status: "completed" });
    expect(await mockCount(t)).toBe(1);
  });

  it("rejects unsigned and wrongly signed callbacks before touching the ledger", async () => {
    const { t, key } = await world();
    const body = { key, type: "request.created", executionId: "x" };
    expect((await post(t, "/automation/claim", body, OUTBOUND)).status).toBe(
      401,
    );
    const unsigned = await t.fetch("/automation/claim", {
      method: "POST",
      body: JSON.stringify(body),
    });
    expect(unsigned.status).toBe(401);
    expect((await event(t, key)).status).toBe("pending");
  });

  it.each([
    ["missing executionId", { type: "request.created" }],
    ["unknown type", { type: "request.exploded", executionId: "x" }],
    ["key/type mismatch", { type: "request.approved", executionId: "x" }],
    [
      "malformed key",
      { key: "../../etc", type: "request.created", executionId: "x" },
    ],
  ])("rejects a signed claim with %s", async (_label, fields) => {
    const { t, key } = await world();
    const res = await post(t, "/automation/claim", { key, ...fields });
    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: "invalid_payload" });
  });

  it("rejects a result without a well-formed claim token", async () => {
    const { t, key } = await world();
    const res = await post(t, "/automation/result", {
      key,
      type: "request.created",
      executionId: "x",
      claimToken: "guess",
      outcome: "sent",
    });
    expect(res.status).toBe(400);
  });
});
