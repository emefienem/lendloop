import { defineApp } from "convex/server";
import { v } from "convex/values";

// Environment variables the deployment must have. Declaring them gives a
// typed `env` (from ./_generated/server) and fails a push early when one is
// missing. Later phases add APP_TIMEZONE and the n8n secrets here.
const app = defineApp({
  env: {
    // Clerk Frontend API URL, e.g. https://<instance>.clerk.accounts.dev
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
  },
});

export default app;
