import { describe, expect, it } from "vitest";
import {
  canBorrowerCancel,
  isOverdue,
  loanPhase,
} from "../../convex/lib/loanRules";
import {
  latestEndDate,
  normalizeRequestMessage,
  REQUEST_LIMITS,
  validateRequestDates,
} from "../../convex/lib/requestRules";

const TODAY = "2027-03-10";

describe("validateRequestDates", () => {
  it("accepts a range starting today", () => {
    expect(validateRequestDates("2027-03-10", "2027-03-12", TODAY)).toEqual({
      ok: true,
      range: { start: "2027-03-10", end: "2027-03-12" },
    });
  });

  it.each([
    ["2027-02-30", "2027-03-12", "startDate", /valid start/],
    ["2027-03-11", "soon", "endDate", /valid end/],
    ["2027-03-09", "2027-03-12", "startDate", /past/],
    ["2027-03-12", "2027-03-12", "endDate", /after the start/],
    ["2027-03-12", "2027-03-11", "endDate", /after the start/],
    ["2027-03-10", "2027-04-09", "endDate", /at most 30 days/], // 31 days inclusive
    ["2027-09-07", "2027-09-08", "startDate", /180 days ahead/], // 181 days out
  ] as const)("rejects %s..%s on %s", (start, end, field, message) => {
    const result = validateRequestDates(start, end, TODAY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.field).toBe(field);
      expect(result.message).toMatch(message);
    }
  });

  it("allows exactly the longest loan and the furthest start", () => {
    expect(validateRequestDates("2027-03-10", "2027-04-08", TODAY).ok).toBe(
      true,
    );
    expect(validateRequestDates("2027-09-06", "2027-09-07", TODAY).ok).toBe(
      true,
    );
  });

  it("gives date pickers the matching latest end date", () => {
    const end = latestEndDate("2027-03-10");
    expect(validateRequestDates("2027-03-10", end, TODAY).ok).toBe(true);
    expect(end).toBe("2027-04-08");
  });
});

describe("normalizeRequestMessage", () => {
  it("turns blank text into undefined and trims", () => {
    expect(normalizeRequestMessage("   \n ")).toEqual({
      ok: true,
      message: undefined,
    });
    expect(normalizeRequestMessage(undefined)).toEqual({
      ok: true,
      message: undefined,
    });
    expect(normalizeRequestMessage("  Hi!\n\n\n\nThanks ")).toEqual({
      ok: true,
      message: "Hi!\n\nThanks",
    });
  });

  it("enforces the length limit", () => {
    expect(
      normalizeRequestMessage("x".repeat(REQUEST_LIMITS.messageMax + 1)).ok,
    ).toBe(false);
  });
});

describe("isOverdue (derived, never stored as the source of truth)", () => {
  const loan = { status: "active" as const, dueDate: "2027-03-10" };

  it("is not overdue on the due date, overdue the day after", () => {
    expect(isOverdue(loan, "2027-03-10")).toBe(false);
    expect(isOverdue(loan, "2027-03-11")).toBe(true);
  });

  it("ignores the stored status projection being stale", () => {
    expect(isOverdue({ ...loan, status: "overdue" }, "2027-03-11")).toBe(true);
    expect(isOverdue({ ...loan, status: "active" }, "2027-03-11")).toBe(true);
  });

  it("is never overdue once returned or cancelled", () => {
    expect(isOverdue({ ...loan, returnedAt: 1 }, "2027-04-01")).toBe(false);
    expect(isOverdue({ ...loan, status: "returned" }, "2027-04-01")).toBe(
      false,
    );
    expect(isOverdue({ ...loan, status: "cancelled" }, "2027-04-01")).toBe(
      false,
    );
  });
});

describe("loanPhase and canBorrowerCancel", () => {
  const loan = {
    status: "active" as const,
    startDate: "2027-03-10",
    dueDate: "2027-03-12",
  };

  it("derives upcoming, ongoing and overdue from the dates", () => {
    expect(loanPhase(loan, "2027-03-09")).toBe("upcoming");
    expect(loanPhase(loan, "2027-03-10")).toBe("ongoing");
    expect(loanPhase(loan, "2027-03-12")).toBe("ongoing");
    expect(loanPhase(loan, "2027-03-13")).toBe("overdue");
  });

  it("reports returned and cancelled regardless of dates", () => {
    expect(loanPhase({ ...loan, returnedAt: 1 }, "2027-04-01")).toBe(
      "returned",
    );
    expect(loanPhase({ ...loan, status: "returned" }, "2027-04-01")).toBe(
      "returned",
    );
    expect(loanPhase({ ...loan, status: "cancelled" }, "2027-03-09")).toBe(
      "cancelled",
    );
  });

  it("lets the borrower cancel only before the first day", () => {
    expect(canBorrowerCancel(loan, "2027-03-09")).toBe(true);
    expect(canBorrowerCancel(loan, "2027-03-10")).toBe(false);
    expect(
      canBorrowerCancel({ ...loan, status: "cancelled" }, "2027-03-09"),
    ).toBe(false);
  });
});
