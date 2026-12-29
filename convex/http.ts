import { httpRouter } from "convex/server";
import { env, httpAction } from "./_generated/server";
import { jsonResponse, readSignedJson } from "./lib/signedRequest";

// HTTP endpoints for n8n. Every route authenticates the caller with the
// n8n -> Convex HMAC secret before doing anything else.

const http = httpRouter();

/**
 * Signed connectivity check: proves n8n can reach Convex and that both
 * sides hold the same inbound secret. Has no side effects.
 */
http.route({
  path: "/automation/health",
  method: "POST",
  handler: httpAction(async (_ctx, request) => {
    const signed = await readSignedJson(
      request,
      env.N8N_INBOUND_SECRET,
      "/automation/health",
    );
    if (!signed.ok) return signed.response;
    return jsonResponse({ ok: true, serverTime: Date.now() });
  }),
});

export default http;
