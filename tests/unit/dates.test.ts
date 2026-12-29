import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarDateIn,
  daysBetween,
  isCalendarDate,
  rangesOverlap,
} from "../../convex/lib/dates";

describe("isCalendarDate", () => {
  it.each(["2027-01-31", "2028-02-29", "2027-12-31"])("accepts %s", (d) => {
    expect(isCalendarDate(d)).toBe(true);
  });

  it.each([
    "2027-02-29", // not a leap year
    "2027-02-30",
    "2027-13-01",
    "2027-00-10",
    "2027-1-5",
    "27-01-05",
    "2027-01-05T00:00",
    "",
    "tomorrow",
  ])("rejects %s", (d) => {
    expect(isCalendarDate(d)).toBe(false);
  });
});

describe("date arithmetic", () => {
  it("adds days across month and year boundaries", () => {
    expect(addDays("2027-12-30", 3)).toBe("2028-01-02");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
  });

  it("counts days between dates", () => {
    expect(daysBetween("2027-01-01", "2027-01-31")).toBe(30);
    expect(daysBetween("2027-01-31", "2027-01-01")).toBe(-30);
  });
});

describe("rangesOverlap (inclusive)", () => {
  const loan = { start: "2027-03-10", end: "2027-03-15" };

  it.each([
    [{ start: "2027-03-01", end: "2027-03-10" }, true], // touches first day
    [{ start: "2027-03-15", end: "2027-03-20" }, true], // touches last day
    [{ start: "2027-03-11", end: "2027-03-12" }, true], // inside
    [{ start: "2027-03-01", end: "2027-03-31" }, true], // covers
    [{ start: "2027-03-01", end: "2027-03-09" }, false], // ends day before
    [{ start: "2027-03-16", end: "2027-03-20" }, false], // starts day after
  ])("%o -> %s", (range, expected) => {
    expect(rangesOverlap(range, loan)).toBe(expected);
    expect(rangesOverlap(loan, range)).toBe(expected);
  });
});

describe("calendarDateIn", () => {
  // 2027-01-01T23:30:00Z is already 2027-01-02 in Lagos (UTC+1).
  const instant = Date.UTC(2027, 0, 1, 23, 30);

  it("uses the configured zone, not UTC", () => {
    expect(calendarDateIn("UTC", instant)).toBe("2027-01-01");
    expect(calendarDateIn("Africa/Lagos", instant)).toBe("2027-01-02");
    expect(calendarDateIn("America/New_York", instant)).toBe("2027-01-01");
  });

  it("fails loudly for an unknown zone", () => {
    expect(() => calendarDateIn("Mars/Olympus_Mons", instant)).toThrow(
      RangeError,
    );
  });
});
