import { v, type Infer } from "convex/values";

// Shared value domains. Adding a category or condition is a one-line change
// here; the schema, function arguments and UI all derive from these lists.

export const TOOL_CATEGORIES = [
  "power_tools",
  "garden",
  "kitchen",
  "camping",
  "other",
] as const;
export const toolCategory = v.union(
  ...TOOL_CATEGORIES.map((category) => v.literal(category)),
);
export type ToolCategory = Infer<typeof toolCategory>;

export const TOOL_CONDITIONS = ["new", "good", "fair", "worn"] as const;
export const toolCondition = v.union(
  ...TOOL_CONDITIONS.map((condition) => v.literal(condition)),
);
export type ToolCondition = Infer<typeof toolCondition>;

export const userRole = v.union(v.literal("user"), v.literal("admin"));
export type UserRole = Infer<typeof userRole>;

export const requestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
);
export type RequestStatus = Infer<typeof requestStatus>;

// Why a request left `pending`; lets the UI and audit log tell a manual
// decline from one caused by a competing approval or an admin removal.
export const requestDecisionReason = v.union(
  v.literal("owner_decision"),
  v.literal("superseded"),
  v.literal("tool_removed"),
  v.literal("borrower_cancelled"),
);

export const loanStatus = v.union(
  v.literal("active"),
  v.literal("overdue"),
  v.literal("returned"),
  v.literal("cancelled"),
);
export type LoanStatus = Infer<typeof loanStatus>;

export const automationEventType = v.union(
  v.literal("request.created"),
  v.literal("request.approved"),
  v.literal("request.declined"),
  v.literal("request.cancelled"),
  v.literal("loan.overdue_reminder"),
);
export type AutomationEventType = Infer<typeof automationEventType>;

export const automationEventStatus = v.union(
  v.literal("pending"),
  v.literal("dispatching"),
  v.literal("claimed"),
  v.literal("completed"),
  v.literal("cancelled"),
  v.literal("failed"),
);
export type AutomationEventStatus = Infer<typeof automationEventStatus>;

/** Calendar date as `YYYY-MM-DD`; format and range are checked in code. */
export const calendarDate = v.string();

/** Small, non-sensitive key/value details attached to an audit record. */
export const auditMetadata = v.record(
  v.string(),
  v.union(v.string(), v.number(), v.boolean(), v.null()),
);
