import type { ToolCategory, ToolCondition } from "./validators";

// Pure listing rules: input normalisation and what an owner may change while
// a tool is involved in requests or loans. Convex functions in ../tools.ts
// apply these; tests exercise them directly.

export const TOOL_LIMITS = {
  name: { min: 2, max: 80 },
  description: { min: 10, max: 500 },
  /** Active (non-archived) listings per owner. */
  activeListingsPerOwner: 50,
} as const;

export type ToolInput = {
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
};

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; field: keyof ToolInput; message: string };

// C0/C1 control characters except tab (\t) and newline (\n).
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Single-line text: no control characters, single spaces, trimmed. */
export function normalizeLine(value: string): string {
  return value.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
}

/** Multi-line text: no control characters, at most one blank line in a row. */
export function normalizeParagraphs(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function lengthError(
  field: "name" | "description",
  label: string,
  length: number,
): string | null {
  const { min, max } = TOOL_LIMITS[field];
  if (length < min) return `${label} must be at least ${min} characters.`;
  if (length > max) return `${label} must be at most ${max} characters.`;
  return null;
}

/**
 * Normalises and checks listing text. Category and condition are already
 * constrained by the argument validators.
 */
export function validateToolInput(
  input: ToolInput,
): ValidationResult<ToolInput> {
  const name = normalizeLine(input.name);
  const description = normalizeParagraphs(input.description);

  const nameError = lengthError("name", "Name", name.length);
  if (nameError) return { ok: false, field: "name", message: nameError };

  const descriptionError = lengthError(
    "description",
    "Description",
    description.length,
  );
  if (descriptionError) {
    return { ok: false, field: "description", message: descriptionError };
  }

  return { ok: true, value: { ...input, name, description } };
}

/** What is currently attached to a tool. */
export type ToolActivity = {
  hasPendingRequests: boolean;
  hasOutstandingLoan: boolean;
};

/**
 * Fields the owner may not change right now, and why.
 *
 * - Name and category identify what a borrower asked for, so they are locked
 *   while a request is pending or a loan is outstanding.
 * - Condition is what the lender vouched for at approval, so it is locked
 *   while a loan is outstanding.
 * - Description stays editable; each loan keeps its own snapshot.
 */
export function lockedFields(
  activity: ToolActivity,
): Partial<Record<keyof ToolInput, string>> {
  const locked: Partial<Record<keyof ToolInput, string>> = {};
  if (activity.hasPendingRequests || activity.hasOutstandingLoan) {
    const reason = activity.hasOutstandingLoan
      ? "the tool is on loan"
      : "there are pending requests";
    locked.name = reason;
    locked.category = reason;
  }
  if (activity.hasOutstandingLoan) {
    locked.condition = "the tool is on loan";
  }
  return locked;
}

/** Fields whose value differs between the stored tool and the new input. */
export function changedFields(
  current: ToolInput,
  next: ToolInput,
): (keyof ToolInput)[] {
  return (Object.keys(next) as (keyof ToolInput)[]).filter(
    (field) => current[field] !== next[field],
  );
}

/** Why the owner cannot remove the listing now, or null if they can. */
export function archiveBlocker(activity: ToolActivity): string | null {
  if (activity.hasOutstandingLoan) {
    return "This tool is on loan. Mark it returned before removing it.";
  }
  if (activity.hasPendingRequests) {
    return "This tool has pending requests. Decline them before removing it.";
  }
  return null;
}
