/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type { AppErrorCode } from "../../convex/lib/errors";
import { DEFAULT_TIME_ZONE } from "../../convex/lib/config";
import { addDays, calendarDateIn } from "../../convex/lib/dates";
import schema from "../../convex/schema";

// All Convex modules, including _generated, minus type declarations. (The
// docs' `!(*.*.*)` extglob matches nothing under Vite 8's glob engine.)
export const modules = import.meta.glob([
  "../../convex/**/*.{ts,js}",
  "!../../convex/**/*.d.ts",
]);

export function newTest() {
  return convexTest(schema, modules);
}

export type TestConvex = ReturnType<typeof newTest>;

const ISSUER = "https://test.clerk.accounts.dev";

/** A Clerk-like identity; tokenIdentifier follows Convex's issuer|subject. */
export function identityFor(
  subject: string,
  extra: Record<string, unknown> = {},
) {
  return {
    issuer: ISSUER,
    subject,
    tokenIdentifier: `${ISSUER}|${subject}`,
    ...extra,
  };
}

/** Inserts a user row directly, bypassing ensure (for fixtures). */
export async function insertUser(
  t: TestConvex,
  subject: string,
  overrides: Partial<Doc<"users">> = {},
): Promise<Id<"users">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("users", {
      tokenIdentifier: `${ISSUER}|${subject}`,
      clerkUserId: subject,
      name: subject,
      emailVerified: true,
      role: "user",
      isTrusted: false,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  });
}

export async function insertTool(
  t: TestConvex,
  ownerId: Id<"users">,
  overrides: Partial<Doc<"tools">> = {},
): Promise<Id<"tools">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("tools", {
      ownerId,
      name: "Cordless drill",
      category: "power_tools",
      condition: "good",
      description: "18V drill with two batteries.",
      isLendingEnabled: true,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  });
}

export async function insertLoan(
  t: TestConvex,
  toolId: Id<"tools">,
  lenderId: Id<"users">,
  borrowerId: Id<"users">,
  overrides: Partial<Doc<"loans">> = {},
): Promise<Id<"loans">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    const requestId = await ctx.db.insert("borrowRequests", {
      toolId,
      ownerId: lenderId,
      borrowerId,
      startDate: "2027-01-10",
      endDate: "2027-01-12",
      status: "approved",
      createdAt: now,
      updatedAt: now,
    });
    return await ctx.db.insert("loans", {
      toolId,
      lenderId,
      borrowerId,
      requestId,
      toolSnapshot: {
        name: "Cordless drill",
        category: "power_tools",
        condition: "good",
        description: "18V drill with two batteries.",
      },
      startDate: "2027-01-10",
      dueDate: "2027-01-12",
      status: "active",
      createdAt: now,
      updatedAt: now,
      ...overrides,
    });
  });
}

/** Asserts that a call fails with a specific application error code. */
export async function expectAppError(
  promise: Promise<unknown>,
  code: AppErrorCode,
): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error(`Expected ${code}, but the call succeeded`);
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: string }>).data.code).toBe(code);
}

export async function insertPendingRequest(
  t: TestConvex,
  toolId: Id<"tools">,
  ownerId: Id<"users">,
  borrowerId: Id<"users">,
): Promise<Id<"borrowRequests">> {
  return await t.run(async (ctx) => {
    const now = Date.now();
    return await ctx.db.insert("borrowRequests", {
      toolId,
      ownerId,
      borrowerId,
      startDate: "2027-02-01",
      endDate: "2027-02-03",
      status: "pending",
      createdAt: now,
      updatedAt: now,
    });
  });
}

/** Audit actions recorded for one target, oldest first. */
export async function auditActions(
  t: TestConvex,
  targetType: Doc<"auditLogs">["targetType"],
  targetId: string,
): Promise<string[]> {
  const rows = await t.run((ctx) =>
    ctx.db
      .query("auditLogs")
      .withIndex("by_target", (q) =>
        q.eq("targetType", targetType).eq("targetId", targetId),
      )
      .take(100),
  );
  return rows.map((row) => row.action);
}

/** Today in the app's default zone, plus an offset, as `YYYY-MM-DD`. */
export function dayFromToday(offset: number): string {
  return addDays(calendarDateIn(DEFAULT_TIME_ZONE, Date.now()), offset);
}

/**
 * Names of a Convex module's public functions, read from the registered
 * functions themselves. (`api.<module>` is a Proxy, so Object.keys on it is
 * always empty and cannot be used for this.)
 */
export function publicFunctions(module: Record<string, unknown>): string[] {
  return Object.entries(module)
    .filter(
      ([, value]) =>
        typeof value === "function" &&
        (value as { isPublic?: boolean }).isPublic === true,
    )
    .map(([name]) => name)
    .sort();
}

export function internalFunctions(module: Record<string, unknown>): string[] {
  return Object.entries(module)
    .filter(
      ([, value]) =>
        typeof value === "function" &&
        (value as { isInternal?: boolean }).isInternal === true,
    )
    .map(([name]) => name)
    .sort();
}
