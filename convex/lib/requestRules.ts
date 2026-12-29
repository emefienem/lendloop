import {
  addDays,
  daysBetween,
  isCalendarDate,
  type CalendarDate,
  type DateRange,
} from "./dates";
import { normalizeParagraphs } from "./toolRules";

// Pure borrowing-request rules, shared by Convex functions and the request
// form. See docs/ARCHITECTURE.md, section 5.

export const REQUEST_LIMITS = {
  /** Longest loan, counting both the start and end day. */
  maxLoanDays: 30,
  /** How far ahead a loan may start. */
  maxDaysAhead: 180,
  messageMax: 300,
  /** Pending requests one borrower may hold across all tools. */
  pendingPerBorrower: 10,
  /** Requests one borrower may create per rolling hour. */
  createdPerHour: 20,
} as const;

export type DateCheck =
  | { ok: true; range: DateRange }
  | { ok: false; field: "startDate" | "endDate"; message: string };

/**
 * Validates a requested range against today's date in APP_TIMEZONE.
 * The end date must be after the start date; both days are part of the loan.
 */
export function validateRequestDates(
  startDate: string,
  endDate: string,
  today: CalendarDate,
): DateCheck {
  if (!isCalendarDate(startDate)) {
    return {
      ok: false,
      field: "startDate",
      message: "Enter a valid start date.",
    };
  }
  if (!isCalendarDate(endDate)) {
    return { ok: false, field: "endDate", message: "Enter a valid end date." };
  }
  if (startDate < today) {
    return {
      ok: false,
      field: "startDate",
      message: "The start date can't be in the past.",
    };
  }
  if (daysBetween(today, startDate) > REQUEST_LIMITS.maxDaysAhead) {
    return {
      ok: false,
      field: "startDate",
      message: `Requests can start at most ${REQUEST_LIMITS.maxDaysAhead} days ahead.`,
    };
  }
  if (endDate <= startDate) {
    return {
      ok: false,
      field: "endDate",
      message: "The end date must be after the start date.",
    };
  }
  if (daysBetween(startDate, endDate) + 1 > REQUEST_LIMITS.maxLoanDays) {
    return {
      ok: false,
      field: "endDate",
      message: `Loans can last at most ${REQUEST_LIMITS.maxLoanDays} days.`,
    };
  }
  return { ok: true, range: { start: startDate, end: endDate } };
}

/** The latest end date allowed for a start date (for date pickers). */
export function latestEndDate(startDate: CalendarDate): CalendarDate {
  return addDays(startDate, REQUEST_LIMITS.maxLoanDays - 1);
}

export type MessageCheck =
  { ok: true; message: string | undefined } | { ok: false; message: string };

/** Optional note to the owner; blank becomes undefined. */
export function normalizeRequestMessage(raw: string | undefined): MessageCheck {
  const message = normalizeParagraphs(raw ?? "");
  if (message.length > REQUEST_LIMITS.messageMax) {
    return {
      ok: false,
      message: `Messages can be at most ${REQUEST_LIMITS.messageMax} characters.`,
    };
  }
  return { ok: true, message: message || undefined };
}
