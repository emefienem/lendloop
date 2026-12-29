// HMAC-SHA256 request signing shared by Convex (both directions), the live
// check script and the tests. Uses only Web Crypto, so it runs in the Convex
// runtime, Node and browsers alike. See docs/ARCHITECTURE.md, section 6.
//
// Signed bytes: UTF-8 of `${timestamp}.${rawBody}`, where rawBody is the
// exact request body string as sent. Never re-serialise JSON before signing
// or verifying: key order and whitespace would change the bytes.

export const TIMESTAMP_HEADER = "x-lendloop-timestamp";
export const SIGNATURE_HEADER = "x-lendloop-signature";
const SIGNATURE_PREFIX = "v1=";

/** Requests older or further in the future than this are rejected. */
export const MAX_CLOCK_SKEW_SECONDS = 300;
/** Shared secrets must be at least this long (hex from `openssl rand -hex 32`). */
export const MIN_SECRET_LENGTH = 32;

export type VerifyFailure =
  | "missing_headers"
  | "malformed_timestamp"
  | "stale_timestamp"
  | "malformed_signature"
  | "bad_signature";

export type VerifyResult = { ok: true } | { ok: false; reason: VerifyFailure };

const encoder = new TextEncoder();

async function importKey(secret: string, usage: "sign" | "verify") {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `HMAC secret must be at least ${MIN_SECRET_LENGTH} characters`,
    );
  }
  return await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function signingInput(
  timestamp: string,
  rawBody: string,
): Uint8Array<ArrayBuffer> {
  return encoder.encode(`${timestamp}.${rawBody}`);
}

/** The signature header value for a body sent at `timestamp` (seconds). */
export async function signature(
  secret: string,
  timestamp: string,
  rawBody: string,
): Promise<string> {
  const key = await importKey(secret, "sign");
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    signingInput(timestamp, rawBody),
  );
  return SIGNATURE_PREFIX + toHex(mac);
}

/** Headers to send with `rawBody`. */
export async function signedHeaders(
  secret: string,
  rawBody: string,
  nowMs: number = Date.now(),
): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(nowMs / 1000));
  return {
    [TIMESTAMP_HEADER]: timestamp,
    [SIGNATURE_HEADER]: await signature(secret, timestamp, rawBody),
  };
}

/**
 * Checks a request's timestamp and signature against the raw body. The
 * signature comparison is constant-time (crypto.subtle.verify). Callers
 * must not reveal the failure reason to the sender; log it instead.
 */
export async function verifySignature(args: {
  secret: string;
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  nowMs?: number;
}): Promise<VerifyResult> {
  const { secret, rawBody, timestamp, signature: header } = args;
  if (!timestamp || !header) return { ok: false, reason: "missing_headers" };
  if (!/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: "malformed_timestamp" };
  }
  const nowSeconds = Math.floor((args.nowMs ?? Date.now()) / 1000);
  if (Math.abs(nowSeconds - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "stale_timestamp" };
  }
  const mac = header.startsWith(SIGNATURE_PREFIX)
    ? fromHex(header.slice(SIGNATURE_PREFIX.length))
    : null;
  if (mac === null) return { ok: false, reason: "malformed_signature" };

  const key = await importKey(secret, "verify");
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    mac,
    signingInput(timestamp, rawBody),
  );
  return valid ? { ok: true } : { ok: false, reason: "bad_signature" };
}
