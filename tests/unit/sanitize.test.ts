import { describe, expect, it } from "vitest";
import { sanitizeErrorMessage, sanitizeLabel } from "../../convex/lib/sanitize";

describe("sanitizeErrorMessage", () => {
  it.each([
    ["Authorization: Bearer abc.def-123", "Authorization: Bearer [redacted]"],
    [
      `signature v1=${"a".repeat(64)} rejected`,
      "signature v1=[redacted] rejected",
    ],
    [
      "token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl here",
      "token [redacted-jwt] here",
    ],
    ["key sk_test_ABCdef123456 leaked", "key [redacted-key] leaked"],
    [`secret ${"f".repeat(64)}`, "secret [redacted-hex]"],
    ["sent to bimpe@example.com failed", "sent to [redacted-email] failed"],
  ])("redacts %s", (input, expected) => {
    expect(sanitizeErrorMessage(input)).toBe(expected);
  });

  it("keeps ordinary diagnostic text", () => {
    expect(
      sanitizeErrorMessage(
        "The service was not able to process your request (HTTP 400)",
      ),
    ).toBe("The service was not able to process your request (HTTP 400)");
  });

  it("strips control characters, collapses whitespace and truncates", () => {
    expect(sanitizeErrorMessage("line1\n\n\tline2\u0007")).toBe("line1 line2");
    const long = sanitizeErrorMessage("x ".repeat(400));
    expect(long.length).toBeLessThanOrEqual(300);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("sanitizeLabel", () => {
  it("trims, removes control characters and caps length", () => {
    expect(sanitizeLabel("  Claim\u0000 event \n")).toBe("Claim event");
    expect(sanitizeLabel("n".repeat(200))).toHaveLength(100);
  });
});
