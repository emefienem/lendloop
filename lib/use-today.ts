"use client";

import { useEffect, useState } from "react";
import { DEFAULT_TIME_ZONE } from "@/convex/lib/config";
import { calendarDateIn, type CalendarDate } from "@/convex/lib/dates";

/**
 * Today's date for display (upcoming / ongoing / overdue labels and which
 * buttons to show). Mirrors the server's default zone and refreshes each
 * minute so labels change at midnight. The server decides for real.
 */
export function useToday(): CalendarDate {
  const [today, setToday] = useState(() =>
    calendarDateIn(DEFAULT_TIME_ZONE, Date.now()),
  );
  useEffect(() => {
    const id = setInterval(
      () => setToday(calendarDateIn(DEFAULT_TIME_ZONE, Date.now())),
      60_000,
    );
    return () => clearInterval(id);
  }, []);
  return today;
}
