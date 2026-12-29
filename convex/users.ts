import type { UserIdentity } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { findUserByIdentity, requireIdentity } from "./lib/auth";
import { appError } from "./lib/errors";
import { userRole } from "./lib/validators";

const MAX_NAME_LENGTH = 100;
const FALLBACK_NAME = "LendLoop member";

/** Profile fields taken from the signed Clerk session token. */
function profileFromIdentity(identity: UserIdentity) {
  const name = identity.name?.trim().slice(0, MAX_NAME_LENGTH);
  return {
    name: name || FALLBACK_NAME,
    email: identity.email,
    // Absent claim means unverified, never verified.
    emailVerified: identity.emailVerified === true,
  };
}

/**
 * Creates the caller's user record on first sign-in and keeps the profile in
 * step with Clerk afterwards. Takes no arguments: identity, role and trust
 * cannot be supplied by the client. New users are always role "user".
 */
export const ensure = mutation({
  args: {},
  returns: v.id("users"),
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const profile = profileFromIdentity(identity);
    const now = Date.now();
    const existing = await findUserByIdentity(ctx, identity);

    if (existing !== null) {
      const changed =
        existing.name !== profile.name ||
        existing.email !== profile.email ||
        existing.emailVerified !== profile.emailVerified;
      if (changed) {
        await ctx.db.patch("users", existing._id, {
          ...profile,
          updatedAt: now,
        });
      }
      return existing._id;
    }

    const userId = await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      clerkUserId: identity.subject,
      ...profile,
      role: "user",
      isTrusted: false,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorId: userId,
      action: "user.created",
      targetType: "user",
      targetId: userId,
    });
    return userId;
  },
});

const currentUserValidator = v.object({
  _id: v.id("users"),
  name: v.string(),
  email: v.union(v.string(), v.null()),
  emailVerified: v.boolean(),
  role: userRole,
  isTrusted: v.boolean(),
});

/**
 * The caller's own account, or null if it hasn't been provisioned yet.
 * Only the caller's record is ever returned.
 */
export const me = query({
  args: {},
  returns: v.union(currentUserValidator, v.null()),
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const user = await findUserByIdentity(ctx, identity);
    return user === null ? null : toCurrentUser(user);
  },
});

function toCurrentUser(user: Doc<"users">) {
  return {
    _id: user._id,
    name: user.name,
    email: user.email ?? null,
    emailVerified: user.emailVerified,
    role: user.role,
    isTrusted: user.isTrusted,
  };
}

/**
 * Operator-only role change, run from the CLI (internal functions cannot be
 * called by clients):
 *   npx convex run users:setRole '{"clerkUserId":"user_...","role":"admin"}'
 */
export const setRole = internalMutation({
  args: { clerkUserId: v.string(), role: userRole },
  returns: v.null(),
  handler: async (ctx, { clerkUserId, role }) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", clerkUserId))
      .unique();
    if (user === null) {
      throw appError("NOT_FOUND", "No user with that Clerk ID has signed in.");
    }
    if (user.role === role) {
      return null;
    }
    await ctx.db.patch("users", user._id, { role, updatedAt: Date.now() });
    await writeAudit(ctx, {
      actorId: undefined,
      action: "user.role_changed",
      targetType: "user",
      targetId: user._id,
      metadata: { from: user.role, to: role, source: "cli" },
    });
    return null;
  },
});
