// Calendar dates as `YYYY-MM-DD` strings. Lexicographic order equals
// chronological order for this format, so ranges compare as strings. All
// arithmetic is done in UTC on the date alone, so no time zone or DST shift
// can move a date by a day.

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export type CalendarDate = string;
export type DateRange = { start: CalendarDate; end: CalendarDate };

/** True for a real calendar date in `YYYY-MM-DD` form (rejects 2027-02-30). */
export function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

function toUtcMs(date: CalendarDate): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): CalendarDate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return fromUtcMs(toUtcMs(date) + days * MS_PER_DAY);
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: CalendarDate, to: CalendarDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

/** Both ranges include their end dates. */
export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  return a.start <= b.end && b.start <= a.end;
}

/**
 * The calendar date at instant `nowMs` in `timeZone` (an IANA name such as
 * "Africa/Lagos"). Throws RangeError for an unknown zone, so a misconfigured
 * APP_TIMEZONE fails loudly instead of silently using UTC.
 */
export function calendarDateIn(timeZone: string, nowMs: number): CalendarDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(nowMs));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  if (!isCalendarDate(date)) {
    throw new Error(`Could not compute a calendar date in ${timeZone}`);
  }
  return date;
}
