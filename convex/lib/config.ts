import { env } from "../_generated/server";
import { calendarDateIn, type CalendarDate } from "./dates";

export const DEFAULT_TIME_ZONE = "Africa/Lagos";

export function appTimeZone(): string {
  return env.APP_TIMEZONE || DEFAULT_TIME_ZONE;
}

/**
 * Today's date in APP_TIMEZONE. Only call from mutations and actions:
 * queries must not read the clock (their results are cached).
 */
export function today(nowMs: number = Date.now()): CalendarDate {
  return calendarDateIn(appTimeZone(), nowMs);
}
