import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import { errorCode, errorMessage } from "../../lib/errors";

// A zone behind UTC, so formatting a UTC-midnight date in the viewer's zone
// would show the previous day. Set before lib/format creates its formatters.
process.env.TZ = "America/Los_Angeles";
const { formatDate, formatDateRange } = await import("../../lib/format");

describe("errorMessage (what the UI shows for a failed call)", () => {
  it("shows the message of an application error", () => {
    const error = new ConvexError({
      code: "CONFLICT",
      message: "The tool is already booked for some of those dates.",
    });
    expect(errorMessage(error)).toBe(
      "The tool is already booked for some of those dates.",
    );
    expect(errorCode(error)).toBe("CONFLICT");
  });

  it("never shows internal details of other errors", () => {
    const internal = new Error(
      "[Request ID: 4fb1] Server Error\nUncaught TypeError: x is undefined at handler (convex/requests.ts:120)",
    );
    expect(errorMessage(internal)).toBe(
      "Something went wrong. Please try again.",
    );
    expect(errorCode(internal)).toBeNull();
    expect(errorMessage("a string", "Custom fallback")).toBe("Custom fallback");
    expect(errorMessage(undefined)).toBe(
      "Something went wrong. Please try again.",
    );
  });

  it("ignores ConvexError data that is not an application error", () => {
    expect(errorMessage(new ConvexError("plain string data"))).toBe(
      "Something went wrong. Please try again.",
    );
    expect(errorMessage(new ConvexError({ message: 42 }))).toBe(
      "Something went wrong. Please try again.",
    );
    expect(errorCode(new ConvexError({ code: 7 }))).toBeNull();
  });
});

describe("formatDateRange (both days count)", () => {
  it("counts a one-day and a multi-day range inclusively", () => {
    expect(formatDateRange("2027-03-10", "2027-03-10")).toBe(
      "10 Mar – 10 Mar 2027 (1 day)",
    );
    expect(formatDateRange("2027-03-10", "2027-03-12")).toBe(
      "10 Mar – 12 Mar 2027 (3 days)",
    );
  });

  it("crosses months, leap days and years correctly", () => {
    expect(formatDateRange("2028-02-28", "2028-03-01")).toBe(
      "28 Feb – 1 Mar 2028 (3 days)",
    );
    expect(formatDateRange("2026-12-30", "2027-01-01")).toBe(
      "30 Dec 2026 – 1 Jan 2027 (3 days)",
    );
  });

  it("formats calendar dates without shifting them by time zone", () => {
    // Midnight UTC would be the previous day in negative-offset zones if
    // the formatter used the viewer's zone.
    expect(formatDate("2027-01-01")).toBe("1 Jan 2027");
  });
});
