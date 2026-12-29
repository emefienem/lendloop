import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import {
  parseClaimBody,
  parseErrorBody,
  parseOverdueBody,
  parseResultBody,
} from "./lib/automationPayloads";
import { today } from "./lib/config";
import { jsonResponse, readSignedJson } from "./lib/signedRequest";

// HTTP endpoints for n8n. Every route authenticates the caller with the
// n8n -> Convex HMAC secret, then validates the payload shape, before doing
// anything else. Idempotency is enforced by the ledger mutations they call,
// so replays inside the signature window change nothing.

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

/** n8n claims an event before sending its notification. */
http.route({
  path: "/automation/claim",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signed = await readSignedJson(
      request,
      env.N8N_INBOUND_SECRET,
      "/automation/claim",
    );
    if (!signed.ok) return signed.response;
    const args = parseClaimBody(signed.body);
    if (args === null) return jsonResponse({ error: "invalid_payload" }, 400);
    return jsonResponse(
      await ctx.runMutation(internal.automation.claimEvent, args),
    );
  }),
});

/** n8n reports the outcome of a claimed event. */
http.route({
  path: "/automation/result",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signed = await readSignedJson(
      request,
      env.N8N_INBOUND_SECRET,
      "/automation/result",
    );
    if (!signed.ok) return signed.response;
    const args = parseResultBody(signed.body);
    if (args === null) return jsonResponse({ error: "invalid_payload" }, 400);
    return jsonResponse(
      await ctx.runMutation(internal.automation.recordResult, args),
    );
  }),
});

/**
 * The overdue-reminder workflow asks for today's reminders. "Today" is
 * decided here, in APP_TIMEZONE, so n8n cannot request reminders for an
 * arbitrary date. Read-only; each reminder is then claimed individually.
 */
http.route({
  path: "/automation/overdue",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signed = await readSignedJson(
      request,
      env.N8N_INBOUND_SECRET,
      "/automation/overdue",
    );
    if (!signed.ok) return signed.response;
    if (parseOverdueBody(signed.body) === null) {
      return jsonResponse({ error: "invalid_payload" }, 400);
    }
    return jsonResponse(
      await ctx.runQuery(internal.automation.listDueReminders, {
        today: today(),
      }),
    );
  }),
});

/**
 * lendloop-error-handler reports a failed n8n execution, so failures are
 * visible to admins in LendLoop rather than only in n8n's execution list.
 */
http.route({
  path: "/automation/error",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const signed = await readSignedJson(
      request,
      env.N8N_INBOUND_SECRET,
      "/automation/error",
    );
    if (!signed.ok) return signed.response;
    const args = parseErrorBody(signed.body);
    if (args === null) return jsonResponse({ error: "invalid_payload" }, 400);
    return jsonResponse(
      await ctx.runMutation(internal.automation.recordWorkflowError, args),
    );
  }),
});

export default http;
