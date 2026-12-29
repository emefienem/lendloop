// Delivery policy for the automation outbox (docs/ARCHITECTURE.md §6).
// Pure functions so the schedule can be tested and reasoned about directly.

/** Total delivery attempts before an event is marked failed. */
export const MAX_ATTEMPTS = 5;

/** How long the dispatcher holds an event while posting it to n8n. */
export const DISPATCH_LEASE_MS = 60_000;
/** How long n8n holds a claim while it sends the notification. */
export const CLAIM_LEASE_MS = 120_000;
/** Timeout for one webhook POST to n8n. */
export const DISPATCH_TIMEOUT_MS = 10_000;

// Waits after the 1st, 2nd, 3rd and 4th failed attempt. With five attempts
// an event keeps retrying for about 81 minutes of n8n downtime before it
// needs an admin (Phase 12) to retry it.
const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;

export function backoffMs(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1;
  return BACKOFF_MS[index] ?? BACKOFF_MS[BACKOFF_MS.length - 1]!;
}

export type FailureDecision =
  { status: "pending"; nextAttemptAt: number } | { status: "failed" };

/**
 * What happens after a failed attempt. Permanent errors (bad configuration,
 * rejected signatures, invalid payloads) are not retried automatically:
 * retrying cannot fix them, so they wait for an admin.
 */
export function afterFailure(
  attempts: number,
  permanent: boolean,
  nowMs: number,
): FailureDecision {
  if (permanent || attempts >= MAX_ATTEMPTS) return { status: "failed" };
  return { status: "pending", nextAttemptAt: nowMs + backoffMs(attempts) };
}

export type DispatchError = { code: string; permanent: boolean };

/** Classifies a webhook response status or network failure. */
export function classifyDispatchFailure(
  outcome: { status: number } | { network: "timeout" | "unreachable" },
): DispatchError {
  if ("network" in outcome) {
    return {
      code: outcome.network === "timeout" ? "n8n_timeout" : "n8n_unreachable",
      permanent: false,
    };
  }
  const { status } = outcome;
  if (status === 401 || status === 403) {
    return { code: "n8n_rejected_signature", permanent: true };
  }
  if (status === 404)
    return { code: "n8n_webhook_not_registered", permanent: false };
  if (status === 408 || status === 429 || status >= 500) {
    return { code: `n8n_http_${status}`, permanent: false };
  }
  return { code: `n8n_http_${status}`, permanent: true };
}

/**
 * Admin retries per failed event. Each gives the event a fresh set of
 * MAX_ATTEMPTS, so a persistently failing event can be retried by a person
 * a few times, but not indefinitely.
 */
export const MAX_MANUAL_RETRIES = 3;
