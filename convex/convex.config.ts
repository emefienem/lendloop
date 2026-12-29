import { defineApp } from "convex/server";
import { v } from "convex/values";

// Environment variables the deployment must have. Declaring them gives a
// typed `env` (from ./_generated/server) and fails a push early when one is
// missing.
const app = defineApp({
  env: {
    // Clerk Frontend API URL, e.g. https://<instance>.clerk.accounts.dev
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // IANA time zone that defines "today" for loan dates. Defaults to
    // Africa/Lagos (see convex/lib/config.ts).
    APP_TIMEZONE: v.optional(v.string()),
    // n8n integration: one secret per direction (docs/ARCHITECTURE.md §6).
    // Generate each with `openssl rand -hex 32`; the same values go in
    // .env.n8n for the n8n container.
    N8N_OUTBOUND_SECRET: v.string(), // signs Convex -> n8n webhooks
    N8N_INBOUND_SECRET: v.string(), // verifies n8n -> Convex calls
    N8N_REQUEST_WEBHOOK_URL: v.string(),
  },
});

export default app;
