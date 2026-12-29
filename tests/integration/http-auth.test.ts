import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_CLOCK_SKEW_SECONDS, signedHeaders } from "../../convex/lib/hmac";
import { MAX_BODY_BYTES } from "../../convex/lib/signedRequest";
import { newTest } from "./setup";

const INBOUND = "i".repeat(64);
const OUTBOUND = "o".repeat(64);
const BODY = '{"check":"health",  "z":1,"a":2}';

let previous: string | undefined;
beforeAll(() => {
  previous = process.env.N8N_INBOUND_SECRET;
  process.env.N8N_INBOUND_SECRET = INBOUND;
});
afterAll(() => {
  if (previous === undefined) delete process.env.N8N_INBOUND_SECRET;
  else process.env.N8N_INBOUND_SECRET = previous;
});

async function post(
  body: string,
  headers: Record<string, string>,
): Promise<{ status: number; json: unknown }> {
  const t = newTest();
  const response = await t.fetch("/automation/health", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
  });
  return { status: response.status, json: await response.json() };
}

describe("POST /automation/health (n8n -> Convex HMAC)", () => {
  it("accepts a correctly signed request", async () => {
    const res = await post(BODY, await signedHeaders(INBOUND, BODY));
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true });
  });

  it.each([
    ["no signature headers", async () => ({})],
    [
      "the outbound secret (wrong direction)",
      () => signedHeaders(OUTBOUND, BODY),
    ],
    [
      "an expired timestamp",
      () =>
        signedHeaders(
          INBOUND,
          BODY,
          Date.now() - (MAX_CLOCK_SKEW_SECONDS + 5) * 1000,
        ),
    ],
    [
      "a timestamp from the future",
      () =>
        signedHeaders(
          INBOUND,
          BODY,
          Date.now() + (MAX_CLOCK_SKEW_SECONDS + 5) * 1000,
        ),
    ],
  ])("rejects %s with a generic 401", async (_label, makeHeaders) => {
    const res = await post(BODY, await makeHeaders());
    expect(res.status).toBe(401);
    expect(res.json).toEqual({ error: "unauthorized" });
  });

  it("rejects a tampered body and a re-serialised body", async () => {
    const headers = await signedHeaders(INBOUND, BODY);
    expect((await post(BODY.replace('"a":2', '"a":3'), headers)).status).toBe(
      401,
    );
    expect((await post(JSON.stringify(JSON.parse(BODY)), headers)).status).toBe(
      401,
    );
  });

  it("rejects an oversized body before verifying", async () => {
    const big = JSON.stringify({ pad: "x".repeat(MAX_BODY_BYTES) });
    const res = await post(big, await signedHeaders(INBOUND, big));
    expect(res.status).toBe(413);
  });

  it("rejects signed but malformed JSON", async () => {
    const res = await post(
      "not json",
      await signedHeaders(INBOUND, "not json"),
    );
    expect(res.status).toBe(400);
  });
});
