import { describe, expect, it } from "vitest";
import {
  overdueReminderKey,
  requestEventKey,
} from "../../convex/lib/eventKeys";

describe("event idempotency keys", () => {
  it("are deterministic for the same logical event", () => {
    expect(requestEventKey("r1", "request.approved")).toBe(
      requestEventKey("r1", "request.approved"),
    );
    expect(overdueReminderKey("l1", "2027-03-11")).toBe(
      "loan:l1:overdue:2027-03-11",
    );
  });

  it("differ per request, type and reminder date", () => {
    const keys = new Set([
      requestEventKey("r1", "request.created"),
      requestEventKey("r1", "request.approved"),
      requestEventKey("r2", "request.created"),
      overdueReminderKey("l1", "2027-03-11"),
      overdueReminderKey("l1", "2027-03-12"),
    ]);
    expect(keys.size).toBe(5);
  });
});
