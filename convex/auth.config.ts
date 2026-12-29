import type { AuthConfig } from "convex/server";
import { env } from "./_generated/server";

// Convex verifies Clerk session tokens. Clerk's Convex integration sets their
// `aud` claim to "convex", which must match applicationID below.
// CLERK_JWT_ISSUER_DOMAIN is set on the Convex deployment, not in .env.local:
//   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<instance>.clerk.accounts.dev
export default {
  providers: [{ domain: env.CLERK_JWT_ISSUER_DOMAIN, applicationID: "convex" }],
} satisfies AuthConfig;
