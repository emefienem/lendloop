import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  MAX_CLOCK_SKEW_SECONDS,
  signature,
  signedHeaders,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  verifySignature,
} from "../../convex/lib/hmac";

const SECRET = "a".repeat(64);
const OTHER_SECRET = "b".repeat(64);
const NOW = Date.UTC(2027, 0, 1, 12, 0, 0);
// Deliberately unusual formatting: key order, spacing and a unicode escape
// that JSON.parse + JSON.stringify would all change.
const RAW_BODY =
  '{"type":"request.created",  "b":2, "a":1, "note":"caf\\u00e9"}';

async function signedAt(nowMs: number, body = RAW_BODY, secret = SECRET) {
  const headers = await signedHeaders(secret, body, nowMs);
  return {
    timestamp: headers[TIMESTAMP_HEADER] ?? null,
    signature: headers[SIGNATURE_HEADER] ?? null,
  };
}

describe("HMAC signing", () => {
  it("matches an independent HMAC-SHA256 over `${timestamp}.${rawBody}`", async () => {
    const timestamp = "1798804800";
    const expected = createHmac("sha256", SECRET)
      .update(`${timestamp}.${RAW_BODY}`, "utf8")
      .digest("hex");
    expect(await signature(SECRET, timestamp, RAW_BODY)).toBe(`v1=${expected}`);
  });

  it("refuses short secrets", async () => {
    await expect(signature("short", "1", "{}")).rejects.toThrow(/at least 32/);
  });
});

describe("verifySignature", () => {
  it("accepts a correctly signed request", async () => {
    const h = await signedAt(NOW);
    expect(
      await verifySignature({
        secret: SECRET,
        rawBody: RAW_BODY,
        ...h,
        nowMs: NOW,
      }),
    ).toEqual({ ok: true });
  });

  it("verifies the raw bytes, not the parsed JSON", async () => {
    const h = await signedAt(NOW);
    const reserialised = JSON.stringify(JSON.parse(RAW_BODY));
    expect(reserialised).not.toBe(RAW_BODY);
    expect(
      await verifySignature({
        secret: SECRET,
        rawBody: reserialised,
        ...h,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a one-byte change to the body", async () => {
    const h = await signedAt(NOW);
    const tampered = RAW_BODY.replace('"a":1', '"a":2');
    expect(
      await verifySignature({
        secret: SECRET,
        rawBody: tampered,
        ...h,
        nowMs: NOW,
      }),
    ).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("rejects a signature made with another secret", async () => {
    const h = await signedAt(NOW, RAW_BODY, OTHER_SECRET);
    expect(
      (
        await verifySignature({
          secret: SECRET,
          rawBody: RAW_BODY,
          ...h,
          nowMs: NOW,
        })
      ).ok,
    ).toBe(false);
  });

  it("rejects a valid signature moved to a different timestamp", async () => {
    const h = await signedAt(NOW);
    const shifted = String(Number(h.timestamp) + 1);
    expect(
      await verifySignature({
        secret: SECRET,
        rawBody: RAW_BODY,
        timestamp: shifted,
        signature: h.signature,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("accepts the edge of the time window and rejects beyond it, both ways", async () => {
    const h = await signedAt(NOW);
    const at = (offsetSeconds: number) =>
      verifySignature({
        secret: SECRET,
        rawBody: RAW_BODY,
        ...h,
        nowMs: NOW + offsetSeconds * 1000,
      });
    expect((await at(MAX_CLOCK_SKEW_SECONDS)).ok).toBe(true);
    expect((await at(-MAX_CLOCK_SKEW_SECONDS)).ok).toBe(true);
    expect(await at(MAX_CLOCK_SKEW_SECONDS + 1)).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
    expect(await at(-(MAX_CLOCK_SKEW_SECONDS + 1))).toEqual({
      ok: false,
      reason: "stale_timestamp",
    });
  });

  it.each([
    [{ timestamp: null }, "missing_headers"],
    [{ signature: null }, "missing_headers"],
    [{ timestamp: "12.5" }, "malformed_timestamp"],
    [{ timestamp: "-5" }, "malformed_timestamp"],
    [{ signature: "deadbeef" }, "malformed_signature"],
    [{ signature: `v2=${"0".repeat(64)}` }, "malformed_signature"],
    [{ signature: `v1=${"Z".repeat(64)}` }, "malformed_signature"],
  ] as const)("rejects %o as %s", async (override, reason) => {
    const h = await signedAt(NOW);
    expect(
      await verifySignature({
        secret: SECRET,
        rawBody: RAW_BODY,
        ...h,
        ...override,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, reason });
  });
});
