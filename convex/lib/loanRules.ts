import type { CalendarDate } from "./dates";
import type { LoanStatus } from "./validators";

// Loan state rules. Overdue is derived here and nowhere else; the stored
// "overdue" status is a projection written by a daily job (section 6).

export type LoanTiming = {
  status: LoanStatus;
  dueDate: CalendarDate;
  returnedAt?: number;
};

/** Active or overdue: the tool is committed to this loan. */
export function isOutstanding(status: LoanStatus): boolean {
  return status === "active" || status === "overdue";
}

/** Overdue from the day after the due date until it is returned. */
export function isOverdue(loan: LoanTiming, today: CalendarDate): boolean {
  return (
    loan.returnedAt === undefined &&
    isOutstanding(loan.status) &&
    today > loan.dueDate
  );
}

export type LoanPhase =
  "upcoming" | "ongoing" | "overdue" | "returned" | "cancelled";

/**
 * What a participant should see for a loan today. "Upcoming", "ongoing" and
 * "overdue" are derived from the dates, never stored.
 */
export function loanPhase(
  loan: LoanTiming & { startDate: CalendarDate },
  today: CalendarDate,
): LoanPhase {
  if (loan.status === "cancelled") return "cancelled";
  if (loan.status === "returned" || loan.returnedAt !== undefined) {
    return "returned";
  }
  if (isOverdue(loan, today)) return "overdue";
  return today < loan.startDate ? "upcoming" : "ongoing";
}

/** The borrower may cancel an approved loan only before its first day. */
export function canBorrowerCancel(
  loan: LoanTiming & { startDate: CalendarDate },
  today: CalendarDate,
): boolean {
  return loan.status === "active" && today < loan.startDate;
}
