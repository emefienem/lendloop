import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { requireToolOwner, requireUser } from "./lib/auth";
import { appError } from "./lib/errors";
import { getToolActivity, outstandingLoans } from "./lib/toolActivity";
import {
  archiveBlocker,
  changedFields,
  lockedFields,
  TOOL_LIMITS,
  validateToolInput,
  type ToolInput,
} from "./lib/toolRules";
import { calendarDate, toolCategory, toolCondition } from "./lib/validators";

const PUBLIC_LIST_LIMIT = 60;
const MAX_PAGE_SIZE = 50;

const toolInputArgs = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
};

function clampPage<T extends { numItems: number }>(opts: T): T {
  return {
    ...opts,
    numItems: Math.min(Math.max(opts.numItems, 1), MAX_PAGE_SIZE),
  };
}

function inputOf(tool: Doc<"tools">): ToolInput {
  return {
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
  };
}

function validated(input: ToolInput): ToolInput {
  const result = validateToolInput(input);
  if (!result.ok) throw appError("INVALID_ARGUMENT", result.message);
  return result.value;
}

/** An owner's live (non-archived) tool, or NOT_FOUND. */
async function requireActiveOwnTool(
  ctx: Parameters<typeof requireToolOwner>[0],
  toolId: Id<"tools">,
) {
  const owned = await requireToolOwner(ctx, toolId);
  if (owned.tool.archivedAt !== undefined) throw appError("NOT_FOUND");
  return owned;
}

// ---------------------------------------------------------------- public

const publicToolValidator = v.object({
  name: v.string(),
  category: toolCategory,
});

/**
 * Listed tools for the public landing page. Deliberately returns only name
 * and category; the return validator rejects any other field, so owner,
 * description and IDs cannot leak through a later code change.
 */
// eslint-disable-next-line @convex-dev/require-access-control -- intentionally public: anonymous visitors, name and category only
export const listPublic = query({
  args: {},
  returns: v.array(publicToolValidator),
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_listed", (q) =>
        q.eq("archivedAt", undefined).eq("isLendingEnabled", true),
      )
      .order("desc")
      .take(PUBLIC_LIST_LIMIT);
    return tools.map(({ name, category }) => ({ name, category }));
  },
});

// ----------------------------------------------------------- authenticated

const browseToolValidator = v.object({
  _id: v.id("tools"),
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
  isOwn: v.boolean(),
  ownerIsTrusted: v.boolean(),
});

async function toBrowseTool(
  ctx: Pick<QueryCtx, "db">,
  viewerId: Id<"users">,
  tool: Doc<"tools">,
) {
  const owner = await ctx.db.get("users", tool.ownerId);
  return {
    _id: tool._id,
    name: tool.name,
    category: tool.category,
    condition: tool.condition,
    description: tool.description,
    isOwn: tool.ownerId === viewerId,
    // Trust is shown as a badge; the owner's identity is not revealed here.
    ownerIsTrusted: owner?.isTrusted ?? false,
  };
}

/** Listed tools for signed-in members, newest first, optionally by category. */
export const browse = query({
  args: {
    paginationOpts: paginationOptsValidator,
    category: v.optional(toolCategory),
  },
  returns: paginationResultValidator(browseToolValidator),
  handler: async (ctx, { paginationOpts, category }) => {
    const user = await requireUser(ctx);
    const listed =
      category === undefined
        ? ctx.db
            .query("tools")
            .withIndex("by_listed", (q) =>
              q.eq("archivedAt", undefined).eq("isLendingEnabled", true),
            )
        : ctx.db
            .query("tools")
            .withIndex("by_listed_category", (q) =>
              q
                .eq("archivedAt", undefined)
                .eq("isLendingEnabled", true)
                .eq("category", category),
            );
    const result = await listed
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map((tool) => toBrowseTool(ctx, user._id, tool)),
      ),
    };
  },
});

const myToolValidator = v.object({
  _id: v.id("tools"),
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
  isLendingEnabled: v.boolean(),
  createdAt: v.number(),
  updatedAt: v.number(),
  hasPendingRequests: v.boolean(),
  hasOutstandingLoan: v.boolean(),
});

async function toMyTool(ctx: Pick<QueryCtx, "db">, tool: Doc<"tools">) {
  const activity = await getToolActivity(ctx, tool._id);
  return {
    _id: tool._id,
    ...inputOf(tool),
    isLendingEnabled: tool.isLendingEnabled,
    createdAt: tool.createdAt,
    updatedAt: tool.updatedAt,
    ...activity,
  };
}

/** The caller's live listings, newest first. */
export const mine = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(myToolValidator),
  handler: async (ctx, { paginationOpts }) => {
    const user = await requireUser(ctx);
    const result = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) =>
        q.eq("ownerId", user._id).eq("archivedAt", undefined),
      )
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((tool) => toMyTool(ctx, tool))),
    };
  },
});

/** One of the caller's live listings, for the edit form. */
export const getMine = query({
  args: { toolId: v.id("tools") },
  returns: myToolValidator,
  handler: async (ctx, { toolId }) => {
    const { tool } = await requireActiveOwnTool(ctx, toolId);
    return await toMyTool(ctx, tool);
  },
});

const dateRangeValidator = v.object({ start: calendarDate, end: calendarDate });

/**
 * A listed tool as seen by a prospective borrower, with the date ranges
 * already taken by outstanding loans (dates only, no borrower details) and
 * the caller's own pending requests for it.
 */
export const getForRequest = query({
  args: { toolId: v.id("tools") },
  returns: v.object({
    tool: browseToolValidator,
    bookedRanges: v.array(dateRangeValidator),
    myPendingRanges: v.array(dateRangeValidator),
  }),
  handler: async (ctx, { toolId }) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (
      tool === null ||
      tool.archivedAt !== undefined ||
      !tool.isLendingEnabled
    ) {
      throw appError("NOT_FOUND");
    }
    const [view, loans, myPending] = await Promise.all([
      toBrowseTool(ctx, user._id, tool),
      outstandingLoans(ctx, toolId),
      ctx.db
        .query("borrowRequests")
        .withIndex("by_borrower_tool_status", (q) =>
          q
            .eq("borrowerId", user._id)
            .eq("toolId", toolId)
            .eq("status", "pending"),
        )
        .take(20),
    ]);
    return {
      tool: view,
      bookedRanges: loans
        .map((loan) => ({ start: loan.startDate, end: loan.dueDate }))
        .sort((a, b) => a.start.localeCompare(b.start)),
      myPendingRanges: myPending.map((r) => ({
        start: r.startDate,
        end: r.endDate,
      })),
    };
  },
});

// ---------------------------------------------------------------- mutations

/** Creates a listing owned by the caller. The owner is never an argument. */
export const create = mutation({
  args: toolInputArgs,
  returns: v.id("tools"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const input = validated(args);

    const live = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) =>
        q.eq("ownerId", user._id).eq("archivedAt", undefined),
      )
      .take(TOOL_LIMITS.activeListingsPerOwner);
    if (live.length >= TOOL_LIMITS.activeListingsPerOwner) {
      throw appError(
        "CONFLICT",
        `You can have at most ${TOOL_LIMITS.activeListingsPerOwner} listings.`,
      );
    }

    const now = Date.now();
    const toolId = await ctx.db.insert("tools", {
      ownerId: user._id,
      ...input,
      isLendingEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorId: user._id,
      action: "tool.created",
      targetType: "tool",
      targetId: toolId,
      metadata: { category: input.category },
    });
    return toolId;
  },
});

/**
 * Edits the caller's listing. Name and category are locked while requests
 * are pending or the tool is on loan; condition while it is on loan.
 */
export const update = mutation({
  args: { toolId: v.id("tools"), ...toolInputArgs },
  returns: v.null(),
  handler: async (ctx, { toolId, ...args }) => {
    const { user, tool } = await requireActiveOwnTool(ctx, toolId);
    const input = validated(args);
    const changed = changedFields(inputOf(tool), input);
    if (changed.length === 0) return null;

    const locked = lockedFields(await getToolActivity(ctx, toolId));
    const blocked = changed.find((field) => locked[field] !== undefined);
    if (blocked !== undefined) {
      throw appError(
        "CONFLICT",
        `You can't change the ${blocked} while ${locked[blocked]}.`,
      );
    }

    await ctx.db.patch("tools", toolId, { ...input, updatedAt: Date.now() });
    await writeAudit(ctx, {
      actorId: user._id,
      action: "tool.updated",
      targetType: "tool",
      targetId: toolId,
      metadata: { fields: changed.join(",") },
    });
    return null;
  },
});

/** Pauses or resumes lending. Paused tools leave the public and browse lists. */
export const setLending = mutation({
  args: { toolId: v.id("tools"), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { toolId, enabled }) => {
    const { user, tool } = await requireActiveOwnTool(ctx, toolId);
    if (tool.isLendingEnabled === enabled) return null;
    await ctx.db.patch("tools", toolId, {
      isLendingEnabled: enabled,
      updatedAt: Date.now(),
    });
    await writeAudit(ctx, {
      actorId: user._id,
      action: enabled ? "tool.lending_resumed" : "tool.lending_paused",
      targetType: "tool",
      targetId: toolId,
    });
    return null;
  },
});

/**
 * Deletes the caller's listing by archiving it, so request and loan history
 * keeps its reference. Refused while requests are pending or the tool is on
 * loan. Repeating it is a no-op.
 */
export const archive = mutation({
  args: { toolId: v.id("tools") },
  returns: v.null(),
  handler: async (ctx, { toolId }) => {
    const { user, tool } = await requireToolOwner(ctx, toolId);
    if (tool.archivedAt !== undefined) return null;

    const blocker = archiveBlocker(await getToolActivity(ctx, toolId));
    if (blocker !== null) throw appError("CONFLICT", blocker);

    const now = Date.now();
    await ctx.db.patch("tools", toolId, {
      archivedAt: now,
      archivedById: user._id,
      archivedReason: "owner_deleted",
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorId: user._id,
      action: "tool.archived",
      targetType: "tool",
      targetId: toolId,
      metadata: { reason: "owner_deleted" },
    });
    return null;
  },
});
