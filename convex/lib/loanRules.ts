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
