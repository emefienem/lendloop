import { ConvexError } from "convex/values";

const FALLBACK_MESSAGE = "Something went wrong. Please try again.";

function appErrorData(
  error: unknown,
): { code?: unknown; message?: unknown } | null {
  if (
    error instanceof ConvexError &&
    typeof error.data === "object" &&
    error.data !== null
  ) {
    return error.data as { code?: unknown; message?: unknown };
  }
  return null;
}

/**
 * A message safe to show the user. Application errors from Convex carry one;
 * anything else (network, unexpected server errors) gets a generic message
 * rather than internal details.
 */
export function errorMessage(
  error: unknown,
  fallback = FALLBACK_MESSAGE,
): string {
  const data = appErrorData(error);
  return typeof data?.message === "string" ? data.message : fallback;
}

export function errorCode(error: unknown): string | null {
  const data = appErrorData(error);
  return typeof data?.code === "string" ? data.code : null;
}
