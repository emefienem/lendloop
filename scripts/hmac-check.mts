// Live HMAC check for both trust boundaries (Phase 9 gate):
//   Convex -> n8n : the request-notification webhook (N8N_OUTBOUND_SECRET)
//   n8n -> Convex : POST /automation/health          (N8N_INBOUND_SECRET)
// Uses convex/lib/hmac.ts, the code Convex itself signs with. Reads secrets
// from .env.n8n and never prints them.
//
//   node --experimental-strip-types scripts/hmac-check.mts

import { readFileSync } from "node:fs";
import {
  MAX_CLOCK_SKEW_SECONDS,
  signedHeaders,
  SIGNATURE_HEADER,
} from "../convex/lib/hmac.ts";

const N8N_URL =
  process.env.N8N_WEBHOOK_URL ??
  "http://localhost:5678/webhook/lendloop-request-notification";
const CONVEX_URL =
  (process.env.CONVEX_SITE_URL ?? "http://127.0.0.1:3211") +
  "/automation/health";

function loadSecrets(): { outbound: string; inbound: string } {
  const env = Object.fromEntries(
    readFileSync(".env.n8n", "utf8")
      .split("\n")
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1),
      ]),
  );
  const outbound = env.N8N_OUTBOUND_SECRET;
  const inbound = env.N8N_INBOUND_SECRET;
  if (!outbound || !inbound) throw new Error(".env.n8n is missing a secret");
  return { outbound, inbound };
}

// A well-formed event for a key that does not exist: n8n verifies it, claims
// it, and Convex answers "not_found", so nothing is sent or changed. Unusual
// formatting on purpose: proves the raw bytes are what is verified.
const BODY =
  '{"type":"request.created",  "key":"request:hmaccheck000000:request.created"}';
// One character different from BODY. Guarded so a future edit to BODY can't
// silently turn this case into an unmodified (and therefore valid) body.
const TAMPERED_BODY = BODY.replace("hmaccheck", "hmacchecj");
if (TAMPERED_BODY === BODY || TAMPERED_BODY.length !== BODY.length) {
  throw new Error(
    "TAMPERED_BODY must differ from BODY by exactly one character",
  );
}
const SKEW_MS = (MAX_CLOCK_SKEW_SECONDS + 30) * 1000;

type Case = {
  name: string;
  body: string;
  headers: () => Promise<Record<string, string>>;
  expect: number;
};

function cases(
  label: "n8n" | "convex",
  secret: string,
  wrongSecret: string,
): Case[] {
  return [
    {
      name: "valid signature",
      body: BODY,
      headers: () => signedHeaders(secret, BODY),
      expect: 200,
    },
    {
      name: "no signature headers",
      body: BODY,
      headers: async () => ({}),
      expect: 401,
    },
    {
      name: "other direction's secret",
      body: BODY,
      headers: () => signedHeaders(wrongSecret, BODY),
      expect: 401,
    },
    {
      name: "corrupted signature",
      body: BODY,
      headers: async () => {
        const h = await signedHeaders(secret, BODY);
        const sig = h[SIGNATURE_HEADER]!;
        return {
          ...h,
          [SIGNATURE_HEADER]:
            sig.slice(0, -1) + (sig.endsWith("0") ? "1" : "0"),
        };
      },
      expect: 401,
    },
    {
      name: "expired timestamp",
      body: BODY,
      headers: () => signedHeaders(secret, BODY, Date.now() - SKEW_MS),
      expect: 401,
    },
    {
      name: "future timestamp",
      body: BODY,
      headers: () => signedHeaders(secret, BODY, Date.now() + SKEW_MS),
      expect: 401,
    },
    {
      name: "body changed by one byte",
      body: TAMPERED_BODY,
      headers: () => signedHeaders(secret, BODY),
      expect: 401,
    },
    {
      name: "signed but invalid payload",
      body: '{"type":"nope"}',
      headers: () => signedHeaders(secret, '{"type":"nope"}'),
      // n8n validates the event shape; the health check accepts any JSON.
      expect: label === "n8n" ? 400 : 200,
    },
    {
      name: "body re-serialised (same JSON value)",
      body: JSON.stringify(JSON.parse(BODY)),
      headers: () => signedHeaders(secret, BODY),
      expect: 401,
    },
  ];
}

async function run(
  label: string,
  target: "n8n" | "convex",
  url: string,
  secret: string,
  wrongSecret: string,
): Promise<boolean> {
  console.log(`\n${label}\n  ${url}`);
  let allPassed = true;
  for (const c of cases(target, secret, wrongSecret)) {
    let status: number | string;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(await c.headers()) },
        body: c.body,
      });
      status = response.status;
    } catch (error) {
      status = `network error: ${(error as Error).message}`;
    }
    const pass = status === c.expect;
    allPassed &&= pass;
    console.log(
      `  ${pass ? "PASS" : "FAIL"}  ${c.name.padEnd(38)} expected ${c.expect}, got ${status}`,
    );
  }
  return allPassed;
}

/**
 * n8n reports healthy before published webhooks are registered, so wait for
 * the webhook to stop answering 404 (any other status means it is live).
 */
async function waitForWebhook(url: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { method: "POST", body: "{}" });
      if (response.status !== 404) return;
    } catch {
      // n8n not accepting connections yet
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error(
    `${url} is not registered; is the workflow imported and published?`,
  );
}

const { outbound, inbound } = loadSecrets();
await waitForWebhook(N8N_URL);
const results = [
  await run(
    "Convex -> n8n (request-notification webhook)",
    "n8n",
    N8N_URL,
    outbound,
    inbound,
  ),
  await run(
    "n8n -> Convex (/automation/health)",
    "convex",
    CONVEX_URL,
    inbound,
    outbound,
  ),
];
const ok = results.every(Boolean);
console.log(`\n${ok ? "All checks passed." : "Some checks FAILED."}`);
process.exit(ok ? 0 : 1);
