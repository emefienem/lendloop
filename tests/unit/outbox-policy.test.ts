import { describe, expect, it } from "vitest";
import {
  composeNotification,
  composeOverdueReminder,
  recipientRoleFor,
} from "../../convex/lib/notifications";
import {
  afterFailure,
  backoffMs,
  classifyDispatchFailure,
  MAX_ATTEMPTS,
} from "../../convex/lib/retryPolicy";

describe("retry policy", () => {
  it("backs off 1m, 5m, 15m, then 60m", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([
      60_000, 300_000, 900_000, 3_600_000, 3_600_000, 3_600_000,
    ]);
  });

  it("retries transient failures until the attempt limit, then fails", () => {
    const now = 1_000;
    expect(afterFailure(1, false, now)).toEqual({
      status: "pending",
      nextAttemptAt: now + 60_000,
    });
    expect(afterFailure(MAX_ATTEMPTS - 1, false, now).status).toBe("pending");
    expect(afterFailure(MAX_ATTEMPTS, false, now)).toEqual({
      status: "failed",
    });
  });

  it("never retries permanent failures automatically", () => {
    expect(afterFailure(1, true, 0)).toEqual({ status: "failed" });
  });

  it.each([
    [{ network: "unreachable" as const }, "n8n_unreachable", false],
    [{ network: "timeout" as const }, "n8n_timeout", false],
    [{ status: 401 }, "n8n_rejected_signature", true],
    [{ status: 404 }, "n8n_webhook_not_registered", false],
    [{ status: 429 }, "n8n_http_429", false],
    [{ status: 503 }, "n8n_http_503", false],
    [{ status: 400 }, "n8n_http_400", true],
  ])("classifies %o as %s (permanent: %s)", (outcome, code, permanent) => {
    expect(classifyDispatchFailure(outcome)).toEqual({ code, permanent });
  });
});

describe("notification content", () => {
  const context = {
    toolName: "Cordless drill",
    startDate: "2027-03-10",
    endDate: "2027-03-12",
    borrowerName: "Bimpe",
    ownerName: "Olu",
  };

  it("notifies the right person for each event", () => {
    expect(recipientRoleFor("request.created")).toBe("owner");
    expect(recipientRoleFor("request.cancelled")).toBe("owner");
    expect(recipientRoleFor("request.approved")).toBe("borrower");
    expect(recipientRoleFor("request.declined")).toBe("borrower");
  });

  it("explains why a request was declined", () => {
    expect(
      composeNotification("request.declined", {
        ...context,
        decisionReason: "superseded",
      }).text,
    ).toMatch(/approved another request/);
    expect(
      composeNotification("request.declined", {
        ...context,
        decisionReason: "tool_removed",
      }).text,
    ).toMatch(/listing was removed/);
  });

  it("names the tool and dates, and never includes an email address", () => {
    for (const type of [
      "request.created",
      "request.approved",
      "request.declined",
      "request.cancelled",
    ] as const) {
      const n = composeNotification(type, context);
      expect(n.subject).toContain("Cordless drill");
      expect(n.text).toContain("2027-03-10 to 2027-03-12");
      expect(n.text).not.toMatch(/@/);
    }
  });
});

describe("overdue reminder content", () => {
  it("addresses the borrower with the due date and how late it is", () => {
    const n = composeOverdueReminder({
      toolName: "Ladder",
      dueDate: "2027-03-10",
      daysOverdue: 3,
      lenderName: "Olu",
    });
    expect(n.recipientRole).toBe("borrower");
    expect(n.subject).toContain("Ladder");
    expect(n.text).toContain(
      "due back on 2027-03-10 and is now 3 days overdue",
    );
    expect(
      composeOverdueReminder({
        toolName: "Ladder",
        dueDate: "2027-03-10",
        daysOverdue: 1,
        lenderName: "Olu",
      }).text,
    ).toContain("1 day overdue");
  });
});
