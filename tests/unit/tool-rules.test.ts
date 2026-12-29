import { describe, expect, it } from "vitest";
import {
  archiveBlocker,
  changedFields,
  lockedFields,
  normalizeLine,
  normalizeParagraphs,
  validateToolInput,
  type ToolInput,
} from "../../convex/lib/toolRules";

const valid: ToolInput = {
  name: "Cordless drill",
  category: "power_tools",
  condition: "good",
  description: "18V drill with two batteries.",
};

describe("normalizeLine", () => {
  it("trims, collapses whitespace and strips control characters", () => {
    expect(normalizeLine("  Hedge\u0000  trimmer\n\t ")).toBe("Hedge trimmer");
  });
});

describe("normalizeParagraphs", () => {
  it("keeps single blank lines but removes runs and control characters", () => {
    expect(
      normalizeParagraphs("Line one\r\n\r\n\r\n\r\nLine\u0007 two   \n"),
    ).toBe("Line one\n\nLine two");
  });
});

describe("validateToolInput", () => {
  it("accepts and normalises valid input", () => {
    const result = validateToolInput({ ...valid, name: "  Cordless   drill " });
    expect(result).toEqual({ ok: true, value: valid });
  });

  it.each([
    ["name", { name: "A" }, /at least 2/],
    ["name", { name: "x".repeat(81) }, /at most 80/],
    ["name", { name: "   \u0000  " }, /at least 2/],
    ["description", { description: "Too short" }, /at least 10/],
    ["description", { description: "x".repeat(501) }, /at most 500/],
  ] as const)("rejects a bad %s", (field, patch, message) => {
    const result = validateToolInput({ ...valid, ...patch });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.field).toBe(field);
      expect(result.message).toMatch(message);
    }
  });

  it("measures length after normalisation", () => {
    // 12 characters of padding around a 1-character name is still too short.
    expect(validateToolInput({ ...valid, name: `      A      ` }).ok).toBe(
      false,
    );
  });
});

describe("lockedFields", () => {
  it("locks nothing for an idle tool", () => {
    expect(
      lockedFields({ hasPendingRequests: false, hasOutstandingLoan: false }),
    ).toEqual({});
  });

  it("locks name and category while requests are pending", () => {
    expect(
      Object.keys(
        lockedFields({ hasPendingRequests: true, hasOutstandingLoan: false }),
      ).sort(),
    ).toEqual(["category", "name"]);
  });

  it("also locks condition while on loan, never description", () => {
    const locked = lockedFields({
      hasPendingRequests: false,
      hasOutstandingLoan: true,
    });
    expect(Object.keys(locked).sort()).toEqual([
      "category",
      "condition",
      "name",
    ]);
    expect(locked.description).toBeUndefined();
  });
});

describe("changedFields", () => {
  it("lists only fields whose values differ", () => {
    expect(changedFields(valid, valid)).toEqual([]);
    expect(
      changedFields(valid, {
        ...valid,
        condition: "fair",
        description: "New text here",
      }),
    ).toEqual(["condition", "description"]);
  });
});

describe("archiveBlocker", () => {
  it("allows archiving an idle tool", () => {
    expect(
      archiveBlocker({ hasPendingRequests: false, hasOutstandingLoan: false }),
    ).toBeNull();
  });

  it("blocks while on loan or with pending requests", () => {
    expect(
      archiveBlocker({ hasPendingRequests: false, hasOutstandingLoan: true }),
    ).toMatch(/on loan/);
    expect(
      archiveBlocker({ hasPendingRequests: true, hasOutstandingLoan: false }),
    ).toMatch(/pending requests/);
  });
});
