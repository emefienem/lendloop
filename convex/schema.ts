import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  auditMetadata,
  automationEventStatus,
  automationEventType,
  calendarDate,
  loanStatus,
  requestDecisionReason,
  requestStatus,
  toolCategory,
  toolCondition,
  userRole,
} from "./lib/validators";

// See docs/ARCHITECTURE.md, section 3. Timestamps are epoch milliseconds;
// loan and request dates are calendar dates in APP_TIMEZONE.

export default defineSchema({
  users: defineTable({
    // Clerk identity as verified by Convex (`issuer|subject`).
    tokenIdentifier: v.string(),
    clerkUserId: v.string(),
    email: v.optional(v.string()),
    emailVerified: v.boolean(),
    name: v.string(),
    // Never accepted from a client; changed only by internal mutations.
    role: userRole,
    isTrusted: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_clerk_user", ["clerkUserId"])
    .index("by_created", ["createdAt"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
    description: v.string(),
    // Owner's switch; availability for given dates is computed from loans.
    isLendingEnabled: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Deletion archives; history (requests, loans) keeps pointing here.
    archivedAt: v.optional(v.number()),
    archivedById: v.optional(v.id("users")),
    archivedReason: v.optional(
      v.union(v.literal("owner_deleted"), v.literal("admin_removed")),
    ),
  })
    .index("by_owner", ["ownerId", "archivedAt"])
    .index("by_listed_category", ["archivedAt", "isLendingEnabled", "category"])
    .index("by_listed", ["archivedAt", "isLendingEnabled", "createdAt"])
    .index("by_created", ["createdAt"])
    // Admin listing search, by name only.
    .searchIndex("search_name", { searchField: "name" }),

  borrowRequests: defineTable({
    toolId: v.id("tools"),
    // Copied from the tool by the server, so incoming requests are indexed.
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: calendarDate,
    endDate: calendarDate,
    message: v.optional(v.string()),
    status: requestStatus,
    createdAt: v.number(),
    updatedAt: v.number(),
    decidedAt: v.optional(v.number()),
    decidedById: v.optional(v.id("users")),
    decisionReason: v.optional(requestDecisionReason),
    supersededByRequestId: v.optional(v.id("borrowRequests")),
  })
    .index("by_borrower", ["borrowerId", "createdAt"])
    .index("by_borrower_status", ["borrowerId", "status"])
    .index("by_borrower_tool_status", ["borrowerId", "toolId", "status"])
    .index("by_owner", ["ownerId", "createdAt"])
    .index("by_owner_status", ["ownerId", "status", "createdAt"])
    .index("by_tool_status", ["toolId", "status"]),

  loans: defineTable({
    toolId: v.id("tools"),
    lenderId: v.id("users"),
    borrowerId: v.id("users"),
    requestId: v.id("borrowRequests"),
    // Listing details as agreed at approval; later edits don't rewrite it.
    toolSnapshot: v.object({
      name: v.string(),
      category: toolCategory,
      condition: toolCondition,
      description: v.string(),
    }),
    startDate: calendarDate,
    dueDate: calendarDate,
    status: loanStatus,
    createdAt: v.number(),
    updatedAt: v.number(),
    returnedAt: v.optional(v.number()),
    returnedById: v.optional(v.id("users")),
    cancelledAt: v.optional(v.number()),
  })
    .index("by_request", ["requestId"])
    .index("by_tool_status", ["toolId", "status"])
    .index("by_status_due", ["status", "dueDate"])
    .index("by_lender", ["lenderId", "status", "startDate"])
    .index("by_borrower", ["borrowerId", "status", "startDate"])
    .index("by_lender_created", ["lenderId", "createdAt"])
    .index("by_borrower_created", ["borrowerId", "createdAt"])
    .index("by_created", ["createdAt"]),

  // Transactional outbox and idempotency ledger for n8n (section 6).
  automationEvents: defineTable({
    // Deterministic: `request:<id>:<type>` or `loan:<id>:overdue:<date>`.
    key: v.string(),
    type: automationEventType,
    requestId: v.optional(v.id("borrowRequests")),
    loanId: v.optional(v.id("loans")),
    status: automationEventStatus,
    attempts: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    nextAttemptAt: v.number(),
    leaseUntil: v.optional(v.number()),
    claimToken: v.optional(v.string()),
    executionId: v.optional(v.string()),
    completedAt: v.optional(v.number()),
    // A code such as `n8n_timeout`, never a raw provider message.
    lastErrorCode: v.optional(v.string()),
    // Admin retries of a failed event; capped (convex/lib/retryPolicy.ts).
    manualRetries: v.optional(v.number()),
  })
    .index("by_key", ["key"])
    .index("by_status_next", ["status", "nextAttemptAt"])
    .index("by_status_lease", ["status", "leaseUntil"])
    .index("by_request", ["requestId"])
    .index("by_loan", ["loanId"]),

  // Failed n8n executions reported by lendloop-error-handler.
  workflowErrors: defineTable({
    workflow: v.string(),
    executionId: v.string(),
    node: v.optional(v.string()),
    errorCode: v.string(),
    // Sanitised (convex/lib/sanitize.ts) and truncated; never raw payloads.
    message: v.optional(v.string()),
    mode: v.optional(v.string()),
    retryOf: v.optional(v.string()),
    eventKey: v.optional(v.string()),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedById: v.optional(v.id("users")),
  })
    .index("by_execution", ["executionId"])
    .index("by_resolved", ["resolvedAt", "createdAt"]),

  // Local notification sink standing in for an email provider. Deduplicated
  // by event key in the same transaction that rechecks business state.
  mockNotifications: defineTable({
    eventKey: v.string(),
    type: automationEventType,
    recipientId: v.id("users"),
    subject: v.string(),
    body: v.string(),
    createdAt: v.number(),
  })
    .index("by_event_key", ["eventKey"])
    .index("by_recipient", ["recipientId", "createdAt"]),

  auditLogs: defineTable({
    // Absent for system actions (cron, automation).
    actorId: v.optional(v.id("users")),
    action: v.string(),
    targetType: v.union(
      v.literal("user"),
      v.literal("tool"),
      v.literal("borrowRequest"),
      v.literal("loan"),
      v.literal("automationEvent"),
      v.literal("workflowError"),
    ),
    targetId: v.string(),
    metadata: v.optional(auditMetadata),
    createdAt: v.number(),
  })
    .index("by_target", ["targetType", "targetId", "createdAt"])
    .index("by_actor", ["actorId", "createdAt"])
    .index("by_created", ["createdAt"]),
});
