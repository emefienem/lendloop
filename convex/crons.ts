import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Hourly rather than daily so the projection catches up within an hour of
// midnight in any APP_TIMEZONE. Convex picks the minute.
crons.hourly("project overdue loans", {}, internal.loans.projectOverdue, {});

// Delivers outbox events to n8n. Each enqueue also schedules an immediate
// run; this is the safety net that retries after failures and recovers
// expired leases, so delivery never depends on the immediate run.
crons.interval(
  "dispatch automation events",
  { minutes: 1 },
  internal.automation.dispatch,
  {},
);

export default crons;
