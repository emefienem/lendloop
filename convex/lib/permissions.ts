import type { Doc, Id } from "../_generated/dataModel";

// Pure authorization rules. The require* helpers in ./auth load records and
// call these; nothing else re-implements them.

export type LoanRole = "lender" | "borrower";
export type RequestRole = "owner" | "borrower";

export function isAdmin(user: Pick<Doc<"users">, "role">): boolean {
  return user.role === "admin";
}

export function ownsTool(
  user: Pick<Doc<"users">, "_id">,
  tool: Pick<Doc<"tools">, "ownerId">,
): boolean {
  return tool.ownerId === user._id;
}

export function loanRoleOf(
  userId: Id<"users">,
  loan: Pick<Doc<"loans">, "lenderId" | "borrowerId">,
): LoanRole | null {
  if (loan.lenderId === userId) return "lender";
  if (loan.borrowerId === userId) return "borrower";
  return null;
}

export function requestRoleOf(
  userId: Id<"users">,
  request: Pick<Doc<"borrowRequests">, "ownerId" | "borrowerId">,
): RequestRole | null {
  if (request.ownerId === userId) return "owner";
  if (request.borrowerId === userId) return "borrower";
  return null;
}
