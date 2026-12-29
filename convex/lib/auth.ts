import type { UserIdentity } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { appError } from "./errors";
import {
  isAdmin,
  loanRoleOf,
  ownsTool,
  requestRoleOf,
  type LoanRole,
  type RequestRole,
} from "./permissions";

// Every public Convex function starts with one of these. The caller's
// identity comes only from the JWT Convex verified; IDs passed as arguments
// are treated as untrusted references and checked against that identity.
//
// Ownership failures throw NOT_FOUND, the same error as a missing record, so
// a caller cannot learn whether someone else's record exists (IDOR).

type AuthCtx = Pick<QueryCtx, "auth" | "db">;

/** The verified Clerk identity. Throws UNAUTHENTICATED if signed out. */
export async function requireIdentity(ctx: {
  auth: QueryCtx["auth"];
}): Promise<UserIdentity> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    throw appError("UNAUTHENTICATED");
  }
  return identity;
}

export async function findUserByIdentity(
  ctx: Pick<QueryCtx, "db">,
  identity: Pick<UserIdentity, "tokenIdentifier">,
): Promise<Doc<"users"> | null> {
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) =>
      q.eq("tokenIdentifier", identity.tokenIdentifier),
    )
    .unique();
}

/** The caller's user record. Throws if signed out or not yet provisioned. */
export async function requireUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const identity = await requireIdentity(ctx);
  const user = await findUserByIdentity(ctx, identity);
  if (user === null) {
    throw appError("USER_NOT_PROVISIONED");
  }
  return user;
}

/** The caller, who must hold the admin role. */
export async function requireAdmin(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (!isAdmin(user)) {
    throw appError("FORBIDDEN");
  }
  return user;
}

/** A tool the caller owns. Archived tools are returned; callers decide. */
export async function requireToolOwner(
  ctx: AuthCtx,
  toolId: Id<"tools">,
): Promise<{ user: Doc<"users">; tool: Doc<"tools"> }> {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (tool === null || !ownsTool(user, tool)) {
    throw appError("NOT_FOUND");
  }
  return { user, tool };
}

/** A loan in which the caller is the lender or the borrower. */
export async function requireLoanParticipant(
  ctx: AuthCtx,
  loanId: Id<"loans">,
): Promise<{ user: Doc<"users">; loan: Doc<"loans">; role: LoanRole }> {
  const user = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  const role = loan === null ? null : loanRoleOf(user._id, loan);
  if (loan === null || role === null) {
    throw appError("NOT_FOUND");
  }
  return { user, loan, role };
}

/**
 * A loan the caller lent. A borrower can see the loan exists, so they get
 * FORBIDDEN rather than NOT_FOUND.
 */
export async function requireLoanLender(
  ctx: AuthCtx,
  loanId: Id<"loans">,
): Promise<{ user: Doc<"users">; loan: Doc<"loans"> }> {
  const { user, loan, role } = await requireLoanParticipant(ctx, loanId);
  if (role !== "lender") {
    throw appError("FORBIDDEN", "Only the lender can do that.");
  }
  return { user, loan };
}

/** A request the caller made or received (as the tool's owner). */
export async function requireRequestParticipant(
  ctx: AuthCtx,
  requestId: Id<"borrowRequests">,
): Promise<{
  user: Doc<"users">;
  request: Doc<"borrowRequests">;
  role: RequestRole;
}> {
  const user = await requireUser(ctx);
  const request = await ctx.db.get("borrowRequests", requestId);
  const role = request === null ? null : requestRoleOf(user._id, request);
  if (request === null || role === null) {
    throw appError("NOT_FOUND");
  }
  return { user, request, role };
}
