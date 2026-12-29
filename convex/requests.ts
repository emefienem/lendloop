import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { writeAudit } from "./lib/audit";
import { requireRequestParticipant, requireUser } from "./lib/auth";
import { today } from "./lib/config";
import { rangesOverlap, type DateRange } from "./lib/dates";
import { appError } from "./lib/errors";
import { isOverdue } from "./lib/loanRules";
import { enqueueRequestEvent } from "./lib/outbox";
import {
  normalizeRequestMessage,
  REQUEST_LIMITS,
  validateRequestDates,
} from "./lib/requestRules";
import { outstandingLoans } from "./lib/toolActivity";
import {
  calendarDate,
  requestDecisionReason,
  requestStatus,
  toolCategory,
} from "./lib/validators";

const MAX_PAGE_SIZE = 50;
const HOUR_MS = 3_600_000;

function clampPage<T extends { numItems: number }>(opts: T): T {
  return {
    ...opts,
    numItems: Math.min(Math.max(opts.numItems, 1), MAX_PAGE_SIZE),
  };
}

function rangeOf(
  request: Pick<Doc<"borrowRequests">, "startDate" | "endDate">,
): DateRange {
  return { start: request.startDate, end: request.endDate };
}

// ---------------------------------------------------------------- create

/**
 * Asks to borrow a tool for a date range. The borrower is the caller and the
 * owner is copied from the tool; neither is an argument.
 */
export const create = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: calendarDate,
    endDate: calendarDate,
    message: v.optional(v.string()),
  },
  returns: v.id("borrowRequests"),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    if (!user.emailVerified) {
      throw appError(
        "FORBIDDEN",
        "Verify your email address before requesting a tool.",
      );
    }

    const tool = await ctx.db.get("tools", args.toolId);
    if (
      tool === null ||
      tool.archivedAt !== undefined ||
      !tool.isLendingEnabled
    ) {
      throw appError("NOT_FOUND", "This tool isn't available to borrow.");
    }
    if (tool.ownerId === user._id) {
      throw appError("FORBIDDEN", "You can't borrow your own tool.");
    }

    const todayDate = today();
    const dates = validateRequestDates(args.startDate, args.endDate, todayDate);
    if (!dates.ok) throw appError("INVALID_ARGUMENT", dates.message);
    const message = normalizeRequestMessage(args.message);
    if (!message.ok) throw appError("INVALID_ARGUMENT", message.message);

    const loans = await outstandingLoans(ctx, tool._id);
    if (loans.some((loan) => isOverdue(loan, todayDate))) {
      throw appError(
        "CONFLICT",
        "This tool is overdue from its current loan. Try again once it's returned.",
      );
    }
    if (
      loans.some((loan) =>
        rangesOverlap(dates.range, {
          start: loan.startDate,
          end: loan.dueDate,
        }),
      )
    ) {
      throw appError(
        "CONFLICT",
        "The tool is already booked for some of those dates.",
      );
    }

    const myPendingForTool = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower_tool_status", (q) =>
        q
          .eq("borrowerId", user._id)
          .eq("toolId", tool._id)
          .eq("status", "pending"),
      )
      .take(REQUEST_LIMITS.pendingPerBorrower);
    if (myPendingForTool.some((r) => rangesOverlap(dates.range, rangeOf(r)))) {
      throw appError(
        "CONFLICT",
        "You already have a pending request for this tool on overlapping dates.",
      );
    }

    const myPending = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower_status", (q) =>
        q.eq("borrowerId", user._id).eq("status", "pending"),
      )
      .take(REQUEST_LIMITS.pendingPerBorrower);
    if (myPending.length >= REQUEST_LIMITS.pendingPerBorrower) {
      throw appError(
        "CONFLICT",
        `You can have at most ${REQUEST_LIMITS.pendingPerBorrower} pending requests.`,
      );
    }

    const now = Date.now();
    const recent = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower", (q) =>
        q.eq("borrowerId", user._id).gt("createdAt", now - HOUR_MS),
      )
      .take(REQUEST_LIMITS.createdPerHour);
    if (recent.length >= REQUEST_LIMITS.createdPerHour) {
      throw appError(
        "CONFLICT",
        "You've made a lot of requests recently. Please try again later.",
      );
    }

    const requestId = await ctx.db.insert("borrowRequests", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: user._id,
      startDate: dates.range.start,
      endDate: dates.range.end,
      ...(message.message !== undefined && { message: message.message }),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorId: user._id,
      action: "request.created",
      targetType: "borrowRequest",
      targetId: requestId,
      metadata: { toolId: tool._id },
    });
    await enqueueRequestEvent(ctx, requestId, "request.created");
    return requestId;
  },
});

// ------------------------------------------------------ cancel / decline

/**
 * The borrower withdraws a pending request. Repeating it is a no-op.
 * (Cancelling an approved request, which also cancels its loan, comes with
 * loans in Phase 7.)
 */
export const cancel = mutation({
  args: { requestId: v.id("borrowRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const { user, request, role } = await requireRequestParticipant(
      ctx,
      requestId,
    );
    if (role !== "borrower") {
      throw appError(
        "FORBIDDEN",
        "Only the person who asked can cancel a request.",
      );
    }
    if (request.status === "cancelled") return null;
    if (request.status !== "pending") {
      throw appError("CONFLICT", "Only pending requests can be cancelled.");
    }
    await closeRequest(
      ctx,
      request,
      user._id,
      "cancelled",
      "borrower_cancelled",
    );
    return null;
  },
});

/** The tool's owner turns down a pending request. Repeating it is a no-op. */
export const decline = mutation({
  args: { requestId: v.id("borrowRequests") },
  returns: v.null(),
  handler: async (ctx, { requestId }) => {
    const { user, request, role } = await requireRequestParticipant(
      ctx,
      requestId,
    );
    if (role !== "owner") {
      throw appError(
        "FORBIDDEN",
        "Only the tool's owner can decline a request.",
      );
    }
    if (request.status === "declined") return null;
    if (request.status !== "pending") {
      throw appError("CONFLICT", "Only pending requests can be declined.");
    }
    await closeRequest(ctx, request, user._id, "declined", "owner_decision");
    return null;
  },
});

async function closeRequest(
  ctx: Parameters<typeof enqueueRequestEvent>[0],
  request: Doc<"borrowRequests">,
  actorId: Id<"users">,
  status: "cancelled" | "declined",
  reason: "borrower_cancelled" | "owner_decision",
) {
  const now = Date.now();
  await ctx.db.patch("borrowRequests", request._id, {
    status,
    decidedAt: now,
    decidedById: actorId,
    decisionReason: reason,
    updatedAt: now,
  });
  await writeAudit(ctx, {
    actorId,
    action: `request.${status}`,
    targetType: "borrowRequest",
    targetId: request._id,
    metadata: { reason },
  });
  await enqueueRequestEvent(ctx, request._id, `request.${status}`);
}

// ---------------------------------------------------------------- queries

const requestToolValidator = v.object({
  _id: v.id("tools"),
  name: v.string(),
  category: toolCategory,
  isAvailable: v.boolean(),
});

const requestFields = {
  _id: v.id("borrowRequests"),
  status: requestStatus,
  startDate: calendarDate,
  endDate: calendarDate,
  message: v.union(v.string(), v.null()),
  createdAt: v.number(),
  decidedAt: v.union(v.number(), v.null()),
  decisionReason: v.union(requestDecisionReason, v.null()),
  tool: requestToolValidator,
};

const myRequestValidator = v.object(requestFields);

const incomingRequestValidator = v.object({
  ...requestFields,
  // The owner sees who is asking (display name only, never email).
  borrowerName: v.string(),
  // Whether the dates now clash with an outstanding loan on the tool.
  clashesWithLoan: v.boolean(),
});

async function baseView(
  ctx: Pick<QueryCtx, "db">,
  request: Doc<"borrowRequests">,
) {
  const tool = await ctx.db.get("tools", request.toolId);
  return {
    _id: request._id,
    status: request.status,
    startDate: request.startDate,
    endDate: request.endDate,
    message: request.message ?? null,
    createdAt: request.createdAt,
    decidedAt: request.decidedAt ?? null,
    decisionReason: request.decisionReason ?? null,
    tool: {
      _id: request.toolId,
      // Tools are archived, never deleted, so the name stays available.
      name: tool?.name ?? "Removed tool",
      category: tool?.category ?? "other",
      isAvailable:
        tool !== null && tool.archivedAt === undefined && tool.isLendingEnabled,
    },
  };
}

async function incomingView(
  ctx: Pick<QueryCtx, "db">,
  request: Doc<"borrowRequests">,
) {
  const [view, borrower, loans] = await Promise.all([
    baseView(ctx, request),
    ctx.db.get("users", request.borrowerId),
    request.status === "pending" ? outstandingLoans(ctx, request.toolId) : [],
  ]);
  return {
    ...view,
    borrowerName: borrower?.name ?? "LendLoop member",
    clashesWithLoan: loans.some((loan) =>
      rangesOverlap(rangeOf(request), {
        start: loan.startDate,
        end: loan.dueDate,
      }),
    ),
  };
}

/** Requests the caller has made, newest first. */
export const mine = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(myRequestValidator),
  handler: async (ctx, { paginationOpts }) => {
    const user = await requireUser(ctx);
    const result = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((r) => baseView(ctx, r))),
    };
  },
});

/** Requests for the caller's tools, newest first, optionally only pending. */
export const incoming = query({
  args: {
    paginationOpts: paginationOptsValidator,
    status: v.optional(v.literal("pending")),
  },
  returns: paginationResultValidator(incomingRequestValidator),
  handler: async (ctx, { paginationOpts, status }) => {
    const user = await requireUser(ctx);
    const requests =
      status === undefined
        ? ctx.db
            .query("borrowRequests")
            .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
        : ctx.db
            .query("borrowRequests")
            .withIndex("by_owner_status", (q) =>
              q.eq("ownerId", user._id).eq("status", status),
            );
    const result = await requests
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(result.page.map((r) => incomingView(ctx, r))),
    };
  },
});
