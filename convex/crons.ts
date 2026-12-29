import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Hourly rather than daily so the projection catches up within an hour of
// midnight in any APP_TIMEZONE. Convex picks the minute.
crons.hourly("project overdue loans", {}, internal.loans.projectOverdue, {});

export default crons;
