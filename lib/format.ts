import { daysBetween, type CalendarDate } from "@/convex/lib/dates";

// Calendar dates are formatted in UTC because they carry no time of day;
// formatting them in the viewer's zone could shift them by a day.
const dayMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayMonthYear = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
});

function utc(date: CalendarDate): Date {
  return new Date(`${date}T00:00:00Z`);
}

export function formatDate(date: CalendarDate): string {
  return dayMonthYear.format(utc(date));
}

/** "10 Mar – 12 Mar 2027 (3 days)". Both days count. */
export function formatDateRange(
  start: CalendarDate,
  end: CalendarDate,
): string {
  const days = daysBetween(start, end) + 1;
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const from = sameYear ? dayMonth.format(utc(start)) : formatDate(start);
  return `${from} – ${formatDate(end)} (${days} ${days === 1 ? "day" : "days"})`;
}

export function formatTimestamp(ms: number): string {
  return timestamp.format(new Date(ms));
}
