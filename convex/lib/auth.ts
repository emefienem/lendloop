import type { UserIdentity } from "convex/server";
import { ConvexError } from "convex/values";
import type { QueryCtx } from "../_generated/server";

/**
 * Returns the Clerk identity Convex verified from the request's JWT.
 * Throws if the caller is not signed in. Callers never pass identity
 * details as arguments; this is the only source of who is calling.
 */
export async function requireIdentity(ctx: {
  auth: QueryCtx["auth"];
}): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw new ConvexError({ code: "UNAUTHENTICATED" });
  }
  return identity;
}
