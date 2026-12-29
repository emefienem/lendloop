import { ConvexError } from "convex/values";

/**
 * Error codes the client may see. Messages are written for end users and
 * never include internal IDs, other users' data or stack details.
 */
export type AppErrorCode =
  | "UNAUTHENTICATED"
  | "USER_NOT_PROVISIONED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_ARGUMENT"
  | "CONFLICT";

export type AppErrorData = { code: AppErrorCode; message: string };

const DEFAULT_MESSAGES: Record<AppErrorCode, string> = {
  UNAUTHENTICATED: "Please sign in to continue.",
  USER_NOT_PROVISIONED: "Your account is still being set up. Please retry.",
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "That item doesn't exist or isn't available to you.",
  INVALID_ARGUMENT: "Some of the information provided isn't valid.",
  CONFLICT: "That action conflicts with the item's current state.",
};

export function appError(
  code: AppErrorCode,
  message: string = DEFAULT_MESSAGES[code],
): ConvexError<AppErrorData> {
  return new ConvexError({ code, message });
}

export function isAppError(error: unknown): error is ConvexError<AppErrorData> {
  return (
    error instanceof ConvexError &&
    typeof error.data === "object" &&
    error.data !== null &&
    "code" in error.data
  );
}
