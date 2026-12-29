import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from "./_generated/server";
import { writeAudit } from "./lib/audit";
import {
  requireLoanLender,
  requireLoanParticipant,
  requireUser,
} from "./lib/auth";
import { today } from "./lib/config";
import { appError } from "./lib/errors";
import { cancelUndeliveredEvents } from "./lib/outbox";
import type { LoanRole } from "./lib/permissions";
import {
  calendarDate,
  loanStatus,
  toolCategory,
  toolCondition,
} from "./lib/validators";

const MAX_PAGE_SIZE = 50;
/** Outstanding loans per user per role that the active view shows. */
const ACTIVE_LIMIT = 100;
/** Loans the overdue projection updates per run before rescheduling. */
const PROJECTION_BATCH = 100;

const loanRole = v.union(v.literal("lender"), v.literal("borrower"));

const loanSummaryValidator = v.object({
  _id: v.id("loans"),
  role: loanRole,
  status: loanStatus,
  startDate: calendarDate,
  dueDate: calendarDate,
  returnedAt: v.union(v.number(), v.null()),
  cancelledAt: v.union(v.number(), v.null()),
  createdAt: v.number(),
  tool: v.object({
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
  }),
  // The other participant's display name.
  counterpartName: v.string(),
});

async function toSummary(
  ctx: Pick<QueryCtx, "db">,
  loan: Doc<"loans">,
  role: LoanRole,
) {
  const counterpart = await ctx.db.get(
    "users",
    role === "lender" ? loan.borrowerId : loan.lenderId,
  );
  return {
    _id: loan._id,
    role,
    status: loan.status,
    startDate: loan.startDate,
    dueDate: loan.dueDate,
    returnedAt: loan.returnedAt ?? null,
    cancelledAt: loan.cancelledAt ?? null,
    createdAt: loan.createdAt,
    tool: {
      name: loan.toolSnapshot.name,
      category: loan.toolSnapshot.category,
      condition: loan.toolSnapshot.condition,
    },
    counterpartName: counterpart?.name ?? "LendLoop member",
  };
}

function clampPage<T extends { numItems: number }>(opts: T): T {
  return {
    ...opts,
    numItems: Math.min(Math.max(opts.numItems, 1), MAX_PAGE_SIZE),
  };
}

// ---------------------------------------------------------------- queries

/**
 * The caller's outstanding loans (active or overdue), as lender and as
 * borrower, ordered by start date. Whether each is upcoming, ongoing or
 * overdue is derived by the caller from the dates.
 */
export const active = query({
  args: {},
  returns: v.array(loanSummaryValidator),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const fetch = (role: LoanRole, status: "active" | "overdue") =>
      role === "lender"
        ? ctx.db
            .query("loans")
            .withIndex("by_lender", (q) =>
              q.eq("lenderId", user._id).eq("status", status),
            )
            .take(ACTIVE_LIMIT)
        : ctx.db
            .query("loans")
            .withIndex("by_borrower", (q) =>
              q.eq("borrowerId", user._id).eq("status", status),
            )
            .take(ACTIVE_LIMIT);
    const groups = await Promise.all(
      (["lender", "borrower"] as const).flatMap((role) =>
        (["active", "overdue"] as const).map(async (status) =>
          Promise.all(
            (await fetch(role, status)).map((loan) =>
              toSummary(ctx, loan, role),
            ),
          ),
        ),
      ),
    );
    return groups.flat().sort((a, b) => a.startDate.localeCompare(b.startDate));
  },
});

/** All of the caller's loans in one role, newest first. */
export const history = query({
  args: { paginationOpts: paginationOptsValidator, role: loanRole },
  returns: paginationResultValidator(loanSummaryValidator),
  handler: async (ctx, { paginationOpts, role }) => {
    const user = await requireUser(ctx);
    const loans =
      role === "lender"
        ? ctx.db
            .query("loans")
            .withIndex("by_lender_created", (q) => q.eq("lenderId", user._id))
        : ctx.db
            .query("loans")
            .withIndex("by_borrower_created", (q) =>
              q.eq("borrowerId", user._id),
            );
    const result = await loans
      .order("desc")
      .paginate(clampPage(paginationOpts));
    return {
      ...result,
      page: await Promise.all(
        result.page.map((loan) => toSummary(ctx, loan, role)),
      ),
    };
  },
});

/**
 * One loan, for its lender or borrower only. Participants see each other's
 * name and email so they can arrange the handover; nobody else can load it.
 */
export const get = query({
  args: { loanId: v.id("loans") },
  returns: v.object({
    ...loanSummaryValidator.fields,
    tool: v.object({
      name: v.string(),
      category: toolCategory,
      condition: toolCondition,
      description: v.string(),
    }),
    counterpartEmail: v.union(v.string(), v.null()),
    requestMessage: v.union(v.string(), v.null()),
    // Lets the borrower cancel before the start (requests.cancel).
    requestId: v.id("borrowRequests"),
  }),
  handler: async (ctx, { loanId }) => {
    const { loan, role } = await requireLoanParticipant(ctx, loanId);
    const [summary, counterpart, request] = await Promise.all([
      toSummary(ctx, loan, role),
      ctx.db.get("users", role === "lender" ? loan.borrowerId : loan.lenderId),
      ctx.db.get("borrowRequests", loan.requestId),
    ]);
    return {
      ...summary,
      tool: loan.toolSnapshot,
      counterpartEmail: counterpart?.email ?? null,
      requestMessage: request?.message ?? null,
      requestId: loan.requestId,
    };
  },
});

// -------------------------------------------------------------- mutations

/**
 * The lender records that the tool is back. Only the lender can do this.
 * Repeating it is a no-op that keeps the original return time and writes no
 * second audit entry. Any reminder not yet sent for the loan is cancelled.
 */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  returns: v.null(),
  handler: async (ctx, { loanId }) => {
    const { user, loan } = await requireLoanLender(ctx, loanId);
    if (loan.status === "returned") return null;
    if (loan.status === "cancelled") {
      throw appError("CONFLICT", "This loan was cancelled.");
    }
    const now = Date.now();
    await ctx.db.patch("loans", loanId, {
      status: "returned",
      returnedAt: now,
      returnedById: user._id,
      updatedAt: now,
    });
    await writeAudit(ctx, {
      actorId: user._id,
      action: "loan.returned",
      targetType: "loan",
      targetId: loanId,
      metadata: { wasOverdue: loan.dueDate < today(now) },
    });
    await cancelUndeliveredEvents(ctx, { loanId });
    return null;
  },
});

// ---------------------------------------------------------------- internal

/**
 * Projects the derived overdue condition onto the stored status so overdue
 * loans can be listed by index. Runs hourly (convex/crons.ts). Nothing relies
 * on it having run: every decision calls isOverdue on the dates directly.
 */
export const projectOverdue = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const todayDate = today();
    const due = await ctx.db
      .query("loans")
      .withIndex("by_status_due", (q) =>
        q.eq("status", "active").lt("dueDate", todayDate),
      )
      .take(PROJECTION_BATCH);
    const now = Date.now();
    for (const loan of due) {
      await ctx.db.patch("loans", loan._id, {
        status: "overdue",
        updatedAt: now,
      });
    }
    if (due.length === PROJECTION_BATCH) {
      await ctx.scheduler.runAfter(0, internal.loans.projectOverdue, {});
    }
    return due.length;
  },
});
