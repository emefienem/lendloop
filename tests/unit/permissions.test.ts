import { describe, expect, it } from "vitest";
import type { Id } from "../../convex/_generated/dataModel";
import { isAdmin, loanRoleOf, ownsTool } from "../../convex/lib/permissions";

const alice = "alice" as Id<"users">;
const bob = "bob" as Id<"users">;
const carol = "carol" as Id<"users">;

describe("isAdmin", () => {
  it("is true only for the admin role", () => {
    expect(isAdmin({ role: "admin" })).toBe(true);
    expect(isAdmin({ role: "user" })).toBe(false);
  });
});

describe("ownsTool", () => {
  it("matches the tool's owner and nobody else", () => {
    expect(ownsTool({ _id: alice }, { ownerId: alice })).toBe(true);
    expect(ownsTool({ _id: bob }, { ownerId: alice })).toBe(false);
  });
});

describe("loanRoleOf", () => {
  const loan = { lenderId: alice, borrowerId: bob };

  it("identifies the lender and the borrower", () => {
    expect(loanRoleOf(alice, loan)).toBe("lender");
    expect(loanRoleOf(bob, loan)).toBe("borrower");
  });

  it("returns null for anyone else", () => {
    expect(loanRoleOf(carol, loan)).toBeNull();
  });
});
