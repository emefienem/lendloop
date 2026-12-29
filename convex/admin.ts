import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { requireAdmin } from "./lib/auth";
import { appError } from "./lib/errors";
import { enqueueRequestEvent } from "./lib/outbox";
import { getToolActivity } from "./lib/toolActivity";
import { normalizeLine } from "./lib/toolRules";
import {
  auditMetadata,
  calendarDate,
  loanStatus,
  toolCategory,
  toolCondition,
  userRole,
} from "./lib/validators";

// Administrator functions. Each one starts with requireAdmin, so a normal
// user calling any of them directly gets FORBIDDEN whatever the UI shows.
// Admins can see emails here to identify accounts; nothing in this module
// is reachable by other users.

const MAX_PAGE_SIZE = 50;
const SEARCH_LIMIT = 50;
const PENDING_PER_TOOL_LIMIT = 200;
const LISTING_COUNT_CAP = 51;

function clampPage<T extends { numItems: number }>(opts: T): T {
  return {
    ...opts,
    numItems: Math.min(Math.max(opts.numItems, 1), MAX_PAGE_SIZE),
  };
}

async function userName(
  ctx: Pick<QueryCtx, "db">,
  userId: Id<"users"> | undefined,
): Promise<string> {
  if (userId === undefined) return "System";
  return (await ctx.db.get("users", userId))?.name ?? "Unknown user";
}

// ------------------------------------------------------------------- loans

const adminLoanValidator = v.object({
  _id: v.id("loans"),
  status: loanStatus,
  startDate: calendarDate,
  dueDate: calendarDate,
  returnedAt: v.union(v.number(), v.null()),
  createdAt: v.number(),
  toolName: v.string(),
  toolCategory: toolCategory,
  lenderName: v.string(),
  borrowerName: v.string(),
});

/** Every loan, newest first, or one status ordered by due date. */
export const listLoans = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(loanStatus),
  },
  returns: paginationResultValidator(adminLoanValidator),
  handler: async (ctx, { paginationOpts, status }) => {
    await requireAdmin(ctx);
    const loans =
      status === undefined
        ? ctx.db.query("loans").withIndex("by_created").order("desc")
        : ctx.db
            .query("loans")
            .withIndex("by_status_due", (q) => q.eq("status", status))
            .order("asc");
    const result = await loans.paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (loan) => ({
          _id: loan._id,
          status: loan.status,
          startDate: loan.startDate,
          dueDate: loan.dueDate,
          returnedAt: loan.returnedAt ?? null,
          createdAt: loan.createdAt,
          toolName: loan.toolSnapshot.name,
          toolCategory: loan.toolSnapshot.category,
          lenderName: await userName(ctx, loan.lenderId),
          borrowerName: await userName(ctx, loan.borrowerId),
        })),
      ),
    };
  },
});

// ---------------------------------------------------------------- listings

const adminToolValidator = v.object({
  _id: v.id("tools"),
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
  isLendingEnabled: v.boolean(),
  createdAt: v.number(),
  archivedAt: v.union(v.number(), v.null()),
  archivedReason: v.union(
    v.literal("owner_deleted"),
    v.literal("admin_removed"),
    v.null(),
  ),
  ownerId: v.id("users"),
  ownerName: v.string(),
  ownerIsTrusted: v.boolean(),
  hasPendingRequests: v.boolean(),
  hasOutstandingLoan: v.boolean(),
});

async function toAdminTool(ctx: Pick<QueryCtx, "db">, tool: Doc<"tools">) {
  const [owner, activity] = await Promise.all([
    ctx.db.get("users", tool.ownerId),
    getToolActivity(ctx, tool._id),
  ]);
  return {
    _id: tool._id,
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
    isLendingEnabled: tool.isLendingEnabled,
    createdAt: tool.createdAt,
    archivedAt: tool.archivedAt ?? null,
    archivedReason: tool.archivedReason ?? null,
    ownerId: tool.ownerId,
    ownerName: owner?.name ?? "Unknown user",
    ownerIsTrusted: owner?.isTrusted ?? false,
    ...activity,
  };
}

/** All listings newest first, including paused and removed ones. */
export const listTools = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(adminToolValidator),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("tools")
      .withIndex("by_created")
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((t) => toAdminTool(ctx, t))),
    };
  },
});

/**
 * Listings whose name matches the search text, best matches first,
 * including paused and removed ones.
 */
export const searchTools = query({
  args: { text: v.string() },
  returns: v.array(adminToolValidator),
  handler: async (ctx, { text }) => {
    await requireAdmin(ctx);
    const term = normalizeLine(text).slice(0, 100);
    if (term === "") return [];
    const tools = await ctx.db
      .query("tools")
      .withSearchIndex("search_name", (q) => q.search("name", term))
      .take(SEARCH_LIMIT);
    return await Promise.all(tools.map((t) => toAdminTool(ctx, t)));
  },
});

/**
 * Removes any listing. It is archived (history keeps its reference) and its
 * pending requests are declined with reason "tool_removed", each with its
 * own audit entry and notification. Refused while the tool is on loan.
 * Removing an already removed or deleted listing is a no-op.
 */
export const removeTool = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    const admin = await requireAdmin(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (tool === null) throw appError("NOT_FOUND");
    if (tool.archivedAt !== undefined) return null;

    const activity = await getToolActivity(ctx, toolId);
    if (activity.hasOutstandingLoan) {
      throw appError(
        "CONFLICT",
        "This tool is on loan. It can be removed once it has been returned.",
      );
    }

    const now = Date.now();
    await ctx.db.patch("tools", toolId, {
      archivedAt: now,
      archivedById: admin._id,
      archivedReason: "admin_removed",
      updatedAt: now,
    });

    const pending = await ctx.db
      .query("borrowRequests")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", toolId).eq("status", "pending"),
      )
      .take(PENDING_PER_TOOL_LIMIT);
    for (const request of pending) {
      await ctx.db.patch("borrowRequests", request._id, {
        status: "declined",
        decidedAt: now,
        decidedById: admin._id,
        decisionReason: "tool_removed",
        updatedAt: now,
      });
      await writeAudit(ctx, {
        actorId: admin._id,
        action: "request.declined",
        targetType: "borrowRequest",
        targetId: request._id,
        metadata: { reason: "tool_removed" },
      });
      await enqueueRequestEvent(ctx, request._id, "request.declined");
    }

    await writeAudit(ctx, {
      actorId: admin._id,
      action: "tool.admin_removed",
      targetType: "tool",
      targetId: toolId,
      metadata: { ownerId: tool.ownerId, declinedRequests: pending.length },
    });
    return null;
  },
});

// ----------------------------------------------------------------- lenders

const adminUserValidator = v.object({
  _id: v.id("users"),
  name: v.string(),
  email: v.union(v.string(), v.null()),
  emailVerified: v.boolean(),
  role: userRole,
  isTrusted: v.boolean(),
  createdAt: v.number(),
  /** Live listings, capped: 51 means "more than 50". */
  liveListings: v.number(),
});

/** Members, newest first, with trust status and how much they lend. */
export const listUsers = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(adminUserValidator),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("users")
      .withIndex("by_created")
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (user) => {
          const listings = await ctx.db
            .query("tools")
            .withIndex("by_owner", (q) =>
              q.eq("ownerId", user._id).eq("archivedAt", undefined),
            )
            .take(LISTING_COUNT_CAP);
          return {
            _id: user._id,
            name: user.name,
            email: user.email ?? null,
            emailVerified: user.emailVerified,
            role: user.role,
            isTrusted: user.isTrusted,
            createdAt: user.createdAt,
            liveListings: listings.length,
          };
        }),
      ),
    };
  },
});

/**
 * Marks a lender as trusted or not. The only way trust changes; users have
 * no function that touches it. Setting the current value is a no-op.
 */
export const setTrusted = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { userId, trusted }) => {
    const admin = await requireAdmin(ctx);
    const user = await ctx.db.get("users", userId);
    if (user === null) throw appError("NOT_FOUND");
    if (user.isTrusted === trusted) return null;
    await ctx.db.patch("users", userId, {
      isTrusted: trusted,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actorId: admin._id,
      action: "user.trust_changed",
      targetType: "user",
      targetId: userId,
      metadata: { from: user.isTrusted, to: trusted },
    });
    return null;
  },
});

// ---------------------------------------------------------------- activity

const auditEntryValidator = v.object({
  _id: v.id("auditLogs"),
  action: v.string(),
  targetType: v.string(),
  targetId: v.string(),
  actorName: v.string(),
  metadata: v.union(auditMetadata, v.null()),
  createdAt: v.number(),
});

/** The audit log, newest first. Entries hold IDs and reasons, never text. */
export const listAudit = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(auditEntryValidator),
  handler: async (ctx, { paginationOpts }) => {
    await requireAdmin(ctx);
    const result = await ctx.db
      .query("auditLogs")
      .withIndex("by_created")
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map(async (entry) => ({
          _id: entry._id,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          actorName: await userName(ctx, entry.actorId),
          metadata: entry.metadata ?? null,
          createdAt: entry.createdAt,
        })),
      ),
    };
  },
});
