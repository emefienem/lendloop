import { describe, expect, it } from "vitest";
import {
  requireAdmin,
  requireLoanLender,
  requireLoanParticipant,
  requireToolOwner,
  requireUser,
} from "../../convex/lib/auth";
import {
  expectAppError,
  identityFor,
  insertLoan,
  insertTool,
  insertUser,
  newTest,
} from "./setup";

// Exercises the helpers against a real (mock) database with real identities,
// via inline queries.

async function world() {
  const t = newTest();
  const lenderId = await insertUser(t, "user_lender");
  const borrowerId = await insertUser(t, "user_borrower");
  await insertUser(t, "user_stranger");
  await insertUser(t, "user_admin", { role: "admin" });
  const toolId = await insertTool(t, lenderId);
  const loanId = await insertLoan(t, toolId, lenderId, borrowerId);
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  return { t, as, lenderId, borrowerId, toolId, loanId };
}

describe("requireUser", () => {
  it("rejects anonymous callers", async () => {
    const { t } = await world();
    await expectAppError(
      t.query((ctx) => requireUser(ctx)),
      "UNAUTHENTICATED",
    );
  });

  it("rejects signed-in callers without a user record", async () => {
    const { as } = await world();
    await expectAppError(
      as("user_unprovisioned").query((ctx) => requireUser(ctx)),
      "USER_NOT_PROVISIONED",
    );
  });

  it("returns the caller's own record", async () => {
    const { as, lenderId } = await world();
    const user = await as("user_lender").query((ctx) => requireUser(ctx));
    expect(user._id).toBe(lenderId);
  });
});

describe("requireAdmin", () => {
  it("rejects normal users", async () => {
    const { as } = await world();
    await expectAppError(
      as("user_lender").query((ctx) => requireAdmin(ctx)),
      "FORBIDDEN",
    );
  });

  it("accepts admins", async () => {
    const { as } = await world();
    const admin = await as("user_admin").query((ctx) => requireAdmin(ctx));
    expect(admin.role).toBe("admin");
  });
});

describe("requireToolOwner", () => {
  it("returns the tool to its owner", async () => {
    const { as, toolId } = await world();
    const { tool } = await as("user_lender").query((ctx) =>
      requireToolOwner(ctx, toolId),
    );
    expect(tool._id).toBe(toolId);
  });

  it("hides another user's tool as NOT_FOUND", async () => {
    const { as, toolId } = await world();
    await expectAppError(
      as("user_stranger").query((ctx) => requireToolOwner(ctx, toolId)),
      "NOT_FOUND",
    );
  });

  it("does not treat admins as owners", async () => {
    const { as, toolId } = await world();
    await expectAppError(
      as("user_admin").query((ctx) => requireToolOwner(ctx, toolId)),
      "NOT_FOUND",
    );
  });

  it("returns NOT_FOUND for a deleted tool", async () => {
    const { t, as, toolId } = await world();
    await t.run((ctx) => ctx.db.delete("tools", toolId));
    await expectAppError(
      as("user_lender").query((ctx) => requireToolOwner(ctx, toolId)),
      "NOT_FOUND",
    );
  });
});

describe("requireLoanParticipant", () => {
  it("returns the caller's role on the loan", async () => {
    const { as, loanId } = await world();
    const lender = await as("user_lender").query((ctx) =>
      requireLoanParticipant(ctx, loanId),
    );
    const borrower = await as("user_borrower").query((ctx) =>
      requireLoanParticipant(ctx, loanId),
    );
    expect(lender.role).toBe("lender");
    expect(borrower.role).toBe("borrower");
  });

  it("hides the loan from everyone else, including admins", async () => {
    const { as, loanId } = await world();
    for (const subject of ["user_stranger", "user_admin"]) {
      await expectAppError(
        as(subject).query((ctx) => requireLoanParticipant(ctx, loanId)),
        "NOT_FOUND",
      );
    }
  });
});

describe("requireLoanLender", () => {
  it("accepts the lender", async () => {
    const { as, loanId } = await world();
    const { loan } = await as("user_lender").query((ctx) =>
      requireLoanLender(ctx, loanId),
    );
    expect(loan._id).toBe(loanId);
  });

  it("refuses the borrower", async () => {
    const { as, loanId } = await world();
    await expectAppError(
      as("user_borrower").query((ctx) => requireLoanLender(ctx, loanId)),
      "FORBIDDEN",
    );
  });

  it("hides the loan from strangers", async () => {
    const { as, loanId } = await world();
    await expectAppError(
      as("user_stranger").query((ctx) => requireLoanLender(ctx, loanId)),
      "NOT_FOUND",
    );
  });
});
