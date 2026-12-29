import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import * as usersModule from "../../convex/users";
import {
  expectAppError,
  identityFor,
  internalFunctions,
  newTest,
  publicFunctions,
} from "./setup";

const alice = identityFor("user_alice", {
  name: "Alice Adeyemi",
  email: "alice@example.com",
  emailVerified: true,
});

describe("users.ensure (provisioning)", () => {
  it("rejects anonymous callers", async () => {
    const t = newTest();
    await expectAppError(t.mutation(api.users.ensure, {}), "UNAUTHENTICATED");
  });

  it("creates a plain user from the verified identity", async () => {
    const t = newTest();
    const userId = await t.withIdentity(alice).mutation(api.users.ensure, {});

    const user = await t.run((ctx) => ctx.db.get("users", userId));
    expect(user).toMatchObject({
      tokenIdentifier: alice.tokenIdentifier,
      clerkUserId: "user_alice",
      name: "Alice Adeyemi",
      email: "alice@example.com",
      emailVerified: true,
      role: "user",
      isTrusted: false,
    });
  });

  it("writes one audit record for the new account", async () => {
    const t = newTest();
    const userId = await t.withIdentity(alice).mutation(api.users.ensure, {});
    const audits = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_target", (q) =>
          q.eq("targetType", "user").eq("targetId", userId),
        )
        .take(10),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "user.created",
      actorId: userId,
    });
  });

  it("is idempotent: repeated and concurrent calls create one row", async () => {
    const t = newTest();
    const asAlice = t.withIdentity(alice);
    const ids = await Promise.all([
      asAlice.mutation(api.users.ensure, {}),
      asAlice.mutation(api.users.ensure, {}),
    ]);
    ids.push(await asAlice.mutation(api.users.ensure, {}));

    expect(new Set(ids).size).toBe(1);
    const rows = await t.run((ctx) => ctx.db.query("users").take(10));
    expect(rows).toHaveLength(1);
  });

  it("syncs profile changes but never role or trust", async () => {
    const t = newTest();
    const userId = await t.withIdentity(alice).mutation(api.users.ensure, {});
    await t.run((ctx) =>
      ctx.db.patch("users", userId, { role: "admin", isTrusted: true }),
    );

    await t
      .withIdentity({ ...alice, name: "Alice A.", emailVerified: false })
      .mutation(api.users.ensure, {});

    const user = await t.run((ctx) => ctx.db.get("users", userId));
    expect(user).toMatchObject({
      name: "Alice A.",
      emailVerified: false,
      role: "admin",
      isTrusted: true,
    });
  });

  it("treats a missing email_verified claim as unverified", async () => {
    const t = newTest();
    const userId = await t
      .withIdentity(identityFor("user_noclaims"))
      .mutation(api.users.ensure, {});
    const user = await t.run((ctx) => ctx.db.get("users", userId));
    expect(user).toMatchObject({
      emailVerified: false,
      name: "LendLoop member",
    });
    expect(user?.email).toBeUndefined();
  });

  it("refuses client-supplied role or trust arguments", async () => {
    const t = newTest();
    // Bypass the TypeScript types the way a hostile client would.
    const ensureWithArgs = makeFunctionReference<
      "mutation",
      Record<string, unknown>
    >("users:ensure");
    await expect(
      t.withIdentity(alice).mutation(ensureWithArgs, { role: "admin" }),
    ).rejects.toThrow(/role/);
    await expect(
      t.withIdentity(alice).mutation(ensureWithArgs, { isTrusted: true }),
    ).rejects.toThrow(/isTrusted/);
    const rows = await t.run((ctx) => ctx.db.query("users").take(10));
    expect(rows).toHaveLength(0);
  });
});

describe("users.me", () => {
  it("rejects anonymous callers", async () => {
    const t = newTest();
    await expectAppError(t.query(api.users.me, {}), "UNAUTHENTICATED");
  });

  it("returns null before provisioning, then only the caller's record", async () => {
    const t = newTest();
    const asAlice = t.withIdentity(alice);
    const asBob = t.withIdentity(identityFor("user_bob", { name: "Bob" }));

    expect(await asAlice.query(api.users.me, {})).toBeNull();
    await asAlice.mutation(api.users.ensure, {});
    await asBob.mutation(api.users.ensure, {});

    const me = await asAlice.query(api.users.me, {});
    expect(me).toMatchObject({ name: "Alice Adeyemi", role: "user" });
    expect(Object.keys(me ?? {}).sort()).toEqual(
      ["_id", "email", "emailVerified", "isTrusted", "name", "role"].sort(),
    );
    expect((await asBob.query(api.users.me, {}))?.name).toBe("Bob");
  });
});

describe("users.setRole (internal, CLI only)", () => {
  it("promotes a user and records an audit entry", async () => {
    const t = newTest();
    const userId = await t.withIdentity(alice).mutation(api.users.ensure, {});

    await t.mutation(internal.users.setRole, {
      clerkUserId: "user_alice",
      role: "admin",
    });

    expect((await t.run((ctx) => ctx.db.get("users", userId)))?.role).toBe(
      "admin",
    );
    const audits = await t.run((ctx) =>
      ctx.db
        .query("auditLogs")
        .withIndex("by_target", (q) =>
          q.eq("targetType", "user").eq("targetId", userId),
        )
        .take(10),
    );
    expect(audits.map((a) => a.action)).toEqual([
      "user.created",
      "user.role_changed",
    ]);
    // A system action: no actor is stored.
    expect(audits[1]).not.toHaveProperty("actorId");
    expect(audits[1]?.metadata).toEqual({
      from: "user",
      to: "admin",
      source: "cli",
    });
  });

  it("is not part of the public API", () => {
    expect(internalFunctions(usersModule)).toEqual(["setRole"]);
    expect(publicFunctions(usersModule)).toEqual(["ensure", "me"]);
  });

  it("fails for an unknown Clerk user", async () => {
    const t = newTest();
    await expectAppError(
      t.mutation(internal.users.setRole, {
        clerkUserId: "user_nobody",
        role: "admin",
      }),
      "NOT_FOUND",
    );
  });
});
