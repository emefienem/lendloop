import { verifySignature, SIGNATURE_HEADER, TIMESTAMP_HEADER } from "./hmac";

/** Largest request body an automation endpoint accepts. */
export const MAX_BODY_BYTES = 64 * 1024;

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

/**
 * Reads and authenticates a signed request from n8n. Verification runs on
 * the raw body text before anything is parsed. On failure the sender gets a
 * generic 401; the specific reason is logged (never the body or secret).
 */
export async function readSignedJson(
  request: Request,
  secret: string,
  endpoint: string,
): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) {
    return {
      ok: false,
      response: jsonResponse({ error: "payload_too_large" }, 413),
    };
  }
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return {
      ok: false,
      response: jsonResponse({ error: "payload_too_large" }, 413),
    };
  }

  const result = await verifySignature({
    secret,
    rawBody,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
  });
  if (!result.ok) {
    console.warn(`[automation] ${endpoint} rejected: ${result.reason}`);
    return {
      ok: false,
      response: jsonResponse({ error: "unauthorized" }, 401),
    };
  }

  try {
    return { ok: true, body: JSON.parse(rawBody) as unknown };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: "invalid_json" }, 400),
    };
  }
}
