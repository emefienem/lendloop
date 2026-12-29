import type { CalendarDate } from "./dates";
import type { AutomationEventType } from "./validators";

// Deterministic idempotency keys for the automation outbox. The same logical
// event always produces the same key, so it can be stored only once.

export type RequestEventType = Extract<
  AutomationEventType,
  `request.${string}`
>;

export function requestEventKey(
  requestId: string,
  type: RequestEventType,
): string {
  return `request:${requestId}:${type}`;
}

export function overdueReminderKey(
  loanId: string,
  reminderDate: CalendarDate,
): string {
  return `loan:${loanId}:overdue:${reminderDate}`;
}
