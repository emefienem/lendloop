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

const REMINDER_KEY = /^loan:([^:]{1,64}):overdue:(\d{4}-\d{2}-\d{2})$/;

/** The loan and reminder date encoded in an overdue reminder key. */
export function parseOverdueReminderKey(
  key: string,
): { loanId: string; reminderDate: CalendarDate } | null {
  const match = REMINDER_KEY.exec(key);
  return match ? { loanId: match[1]!, reminderDate: match[2]! } : null;
}
