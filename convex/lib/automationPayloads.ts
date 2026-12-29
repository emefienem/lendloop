import type { AutomationEventType } from "./validators";

// Shape checks for n8n callback bodies, applied after the signature has been
// verified. Anything unexpected is rejected with 400 rather than guessed at.

const EVENT_TYPES: readonly AutomationEventType[] = [
  "request.created",
  "request.approved",
  "request.declined",
  "request.cancelled",
  "loan.overdue_reminder",
];
// Document IDs are lowercase base32 in Convex and "<n>;<table>" in
// convex-test. Keys are only ever matched exactly against stored events, so
// this is a shape check, not a trust decision.
const ID = "[A-Za-z0-9;_]{1,64}";
const KEY_PATTERN = new RegExp(
  `^(request:${ID}:request\\.(created|approved|declined|cancelled)|loan:${ID}:overdue:\\d{4}-\\d{2}-\\d{2})$`,
);
const EXECUTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TOKEN_PATTERN = /^[0-9a-f-]{36}$/;
const ERROR_CODE_PATTERN = /^[a-z0-9_]{1,64}$/;

type Body = Record<string, unknown>;

function isObject(value: unknown): value is Body {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function eventFields(body: Body) {
  const { key, type, executionId } = body;
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) return null;
  if (
    typeof type !== "string" ||
    !EVENT_TYPES.includes(type as AutomationEventType)
  )
    return null;
  if (
    !key.endsWith(type) &&
    !(type === "loan.overdue_reminder" && key.startsWith("loan:"))
  )
    return null;
  if (
    typeof executionId !== "string" ||
    !EXECUTION_ID_PATTERN.test(executionId)
  )
    return null;
  return { key, type: type as AutomationEventType, executionId };
}

export function parseClaimBody(body: unknown) {
  return isObject(body) ? eventFields(body) : null;
}

export function parseResultBody(body: unknown) {
  if (!isObject(body)) return null;
  const fields = eventFields(body);
  if (fields === null) return null;
  const { claimToken, outcome, errorCode, retryable } = body;
  if (typeof claimToken !== "string" || !TOKEN_PATTERN.test(claimToken))
    return null;
  if (outcome !== "sent" && outcome !== "failed") return null;
  if (
    errorCode !== undefined &&
    (typeof errorCode !== "string" || !ERROR_CODE_PATTERN.test(errorCode))
  ) {
    return null;
  }
  if (retryable !== undefined && typeof retryable !== "boolean") return null;
  return {
    ...fields,
    claimToken,
    outcome: outcome as "sent" | "failed",
    ...(errorCode !== undefined && { errorCode: errorCode as string }),
    ...(retryable !== undefined && { retryable: retryable as boolean }),
  };
}

/** Body of the reminder listing request: only the n8n execution ID. */
export function parseOverdueBody(body: unknown) {
  if (!isObject(body)) return null;
  const { executionId } = body;
  if (
    typeof executionId !== "string" ||
    !EXECUTION_ID_PATTERN.test(executionId)
  ) {
    return null;
  }
  return { executionId };
}

const ERROR_FIELD_LIMITS = {
  workflow: 100,
  node: 100,
  mode: 32,
  message: 2000,
} as const;

/**
 * Body of an error report from lendloop-error-handler. Free-text fields are
 * length-checked here and sanitised before storage.
 */
export function parseErrorBody(body: unknown) {
  if (!isObject(body)) return null;
  const {
    workflow,
    executionId,
    node,
    errorCode,
    message,
    mode,
    retryOf,
    eventKey,
  } = body;
  const optionalText = (value: unknown, max: number) =>
    value === undefined ||
    value === null ||
    (typeof value === "string" && value.length <= max);
  if (
    typeof workflow !== "string" ||
    workflow.length === 0 ||
    workflow.length > ERROR_FIELD_LIMITS.workflow
  )
    return null;
  if (
    typeof executionId !== "string" ||
    !EXECUTION_ID_PATTERN.test(executionId)
  )
    return null;
  if (typeof errorCode !== "string" || !ERROR_CODE_PATTERN.test(errorCode))
    return null;
  if (!optionalText(node, ERROR_FIELD_LIMITS.node)) return null;
  if (!optionalText(mode, ERROR_FIELD_LIMITS.mode)) return null;
  if (!optionalText(message, ERROR_FIELD_LIMITS.message)) return null;
  if (
    retryOf !== undefined &&
    retryOf !== null &&
    (typeof retryOf !== "string" || !EXECUTION_ID_PATTERN.test(retryOf))
  ) {
    return null;
  }
  if (
    eventKey !== undefined &&
    eventKey !== null &&
    (typeof eventKey !== "string" || !KEY_PATTERN.test(eventKey))
  ) {
    return null;
  }
  return {
    workflow,
    executionId,
    errorCode,
    ...(typeof node === "string" && { node }),
    ...(typeof mode === "string" && { mode }),
    ...(typeof message === "string" && { message }),
    ...(typeof retryOf === "string" && { retryOf }),
    ...(typeof eventKey === "string" && { eventKey }),
  };
}
