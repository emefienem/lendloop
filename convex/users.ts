import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireIdentity } from "./lib/auth";

/**
 * Echoes the caller's verified identity back to them. Used to confirm the
 * Clerk -> Convex integration; user provisioning arrives in Phase 4.
 *
 * `name`, `email` and `emailVerified` come from optional session-token claims
 * configured in Clerk (see docs/ARCHITECTURE.md, section 4). `null` means the
 * claim is absent, which is different from `emailVerified: false`.
 */
export const viewerIdentity = query({
  args: {},
  returns: v.object({
    subject: v.string(),
    name: v.union(v.string(), v.null()),
    email: v.union(v.string(), v.null()),
    emailVerified: v.union(v.boolean(), v.null()),
  }),
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    return {
      subject: identity.subject,
      name: identity.name ?? null,
      email: identity.email ?? null,
      emailVerified: identity.emailVerified ?? null,
    };
  },
});
