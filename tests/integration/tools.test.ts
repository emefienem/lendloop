import { makeFunctionReference } from "convex/server";
import { describe, expect, it } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  auditActions,
  expectAppError,
  identityFor,
  insertLoan,
  insertPendingRequest,
  insertTool,
  insertUser,
  newTest,
  type TestConvex,
} from "./setup";

const drill = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "18V drill with two batteries.",
};
const page = { paginationOpts: { numItems: 20, cursor: null } };

async function world() {
  const t = newTest();
  const ownerId = await insertUser(t, "user_owner", { isTrusted: true });
  const otherId = await insertUser(t, "user_other");
  const as = (subject: string) => t.withIdentity(identityFor(subject));
  return { t, as, ownerId, otherId };
}

async function createAsOwner(
  t: TestConvex,
  input = drill,
): Promise<Id<"tools">> {
  return await t
    .withIdentity(identityFor("user_owner"))
    .mutation(api.tools.create, input);
}

describe("tools.listPublic", () => {
  it("works anonymously and returns only name and category", async () => {
    const { t } = await world();
    await createAsOwner(t);
    const list = await t.query(api.tools.listPublic, {});
    expect(list).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  it("excludes paused and archived tools", async () => {
    const { t, ownerId } = await world();
    await insertTool(t, ownerId, {
      name: "Paused saw",
      isLendingEnabled: false,
    });
    await insertTool(t, ownerId, { name: "Old rake", archivedAt: Date.now() });
    await insertTool(t, ownerId, { name: "Tent", category: "camping" });
    const list = await t.query(api.tools.listPublic, {});
    expect(list.map((tool) => tool.name)).toEqual(["Tent"]);
  });
});

describe("tools.create", () => {
  it("rejects anonymous callers", async () => {
    const { t } = await world();
    await expectAppError(
      t.mutation(api.tools.create, drill),
      "UNAUTHENTICATED",
    );
  });

  it("creates a listing owned by the caller, normalised and audited", async () => {
    const { t, ownerId } = await world();
    const toolId = await createAsOwner(t, {
      ...drill,
      name: "  Cordless   drill ",
    });
    const tool = await t.run((ctx) => ctx.db.get("tools", toolId));
    expect(tool).toMatchObject({
      ownerId,
      name: "Cordless drill",
      isLendingEnabled: true,
    });
    expect(await auditActions(t, "tool", toolId)).toEqual(["tool.created"]);
  });

  it("validates input on the server", async () => {
    const { t } = await world();
    await expectAppError(
      createAsOwner(t, { ...drill, name: "A" }),
      "INVALID_ARGUMENT",
    );
    await expectAppError(
      createAsOwner(t, { ...drill, description: "short" }),
      "INVALID_ARGUMENT",
    );
  });

  it("rejects an unknown category and a client-supplied owner", async () => {
    const { t, otherId } = await world();
    const createRaw = makeFunctionReference<
      "mutation",
      Record<string, unknown>
    >("tools:create");
    const asOwner = t.withIdentity(identityFor("user_owner"));
    await expect(
      asOwner.mutation(createRaw, { ...drill, category: "weapons" }),
    ).rejects.toThrow(/Expected one of literal.*"weapons"/);
    await expect(
      asOwner.mutation(createRaw, { ...drill, ownerId: otherId }),
    ).rejects.toThrow(/ownerId/);
  });

  it("caps live listings per owner", async () => {
    const { t, ownerId } = await world();
    for (let i = 0; i < 50; i++) {
      await insertTool(t, ownerId, { name: `Tool ${i}` });
    }
    await expectAppError(createAsOwner(t), "CONFLICT");
  });
});

describe("tools.update", () => {
  it("lets the owner edit and audits the changed fields", async () => {
    const { t } = await world();
    const toolId = await createAsOwner(t);
    await t
      .withIdentity(identityFor("user_owner"))
      .mutation(api.tools.update, { toolId, ...drill, condition: "fair" });
    expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.condition).toBe(
      "fair",
    );
    expect(await auditActions(t, "tool", toolId)).toEqual([
      "tool.created",
      "tool.updated",
    ]);
  });

  it("is a no-op without changes (no audit entry)", async () => {
    const { t } = await world();
    const toolId = await createAsOwner(t);
    await t
      .withIdentity(identityFor("user_owner"))
      .mutation(api.tools.update, { toolId, ...drill });
    expect(await auditActions(t, "tool", toolId)).toEqual(["tool.created"]);
  });

  it("hides another user's listing as NOT_FOUND and leaves it unchanged", async () => {
    const { t, as } = await world();
    const toolId = await createAsOwner(t);
    await expectAppError(
      as("user_other").mutation(api.tools.update, {
        toolId,
        ...drill,
        name: "Mine now",
      }),
      "NOT_FOUND",
    );
    expect((await t.run((ctx) => ctx.db.get("tools", toolId)))?.name).toBe(
      "Cordless drill",
    );
  });

  it("locks name and category while a request is pending", async () => {
    const { t, ownerId, otherId } = await world();
    const toolId = await createAsOwner(t);
    await insertPendingRequest(t, toolId, ownerId, otherId);
    const asOwner = t.withIdentity(identityFor("user_owner"));

    await expectAppError(
      asOwner.mutation(api.tools.update, {
        toolId,
        ...drill,
        name: "Impact driver",
      }),
      "CONFLICT",
    );
    // Description and condition remain editable.
    await asOwner.mutation(api.tools.update, {
      toolId,
      ...drill,
      condition: "fair",
      description: "Now with a third battery.",
    });
  });

  it("locks condition while the tool is on loan", async () => {
    const { t, ownerId, otherId } = await world();
    const toolId = await createAsOwner(t);
    await insertLoan(t, toolId, ownerId, otherId);
    await expectAppError(
      t
        .withIdentity(identityFor("user_owner"))
        .mutation(api.tools.update, { toolId, ...drill, condition: "worn" }),
      "CONFLICT",
    );
  });
});

describe("tools.archive (delete)", () => {
  it("archives the owner's listing once, idempotently", async () => {
    const { t } = await world();
    const toolId = await createAsOwner(t);
    const asOwner = t.withIdentity(identityFor("user_owner"));
    await asOwner.mutation(api.tools.archive, { toolId });
    await asOwner.mutation(api.tools.archive, { toolId });

    const tool = await t.run((ctx) => ctx.db.get("tools", toolId));
    expect(tool).toMatchObject({ archivedReason: "owner_deleted" });
    expect(await auditActions(t, "tool", toolId)).toEqual([
      "tool.created",
      "tool.archived",
    ]);
    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
  });

  it("refuses another user's listing", async () => {
    const { t, as } = await world();
    const toolId = await createAsOwner(t);
    await expectAppError(
      as("user_other").mutation(api.tools.archive, { toolId }),
      "NOT_FOUND",
    );
    expect(
      (await t.run((ctx) => ctx.db.get("tools", toolId)))?.archivedAt,
    ).toBeUndefined();
  });

  it("is blocked by pending requests and outstanding loans", async () => {
    const { t, ownerId, otherId } = await world();
    const asOwner = t.withIdentity(identityFor("user_owner"));
    const requested = await createAsOwner(t);
    await insertPendingRequest(t, requested, ownerId, otherId);
    const onLoan = await createAsOwner(t, { ...drill, name: "Ladder" });
    await insertLoan(t, onLoan, ownerId, otherId);

    await expectAppError(
      asOwner.mutation(api.tools.archive, { toolId: requested }),
      "CONFLICT",
    );
    await expectAppError(
      asOwner.mutation(api.tools.archive, { toolId: onLoan }),
      "CONFLICT",
    );
  });

  it("makes archived tools uneditable", async () => {
    const { t } = await world();
    const toolId = await createAsOwner(t);
    const asOwner = t.withIdentity(identityFor("user_owner"));
    await asOwner.mutation(api.tools.archive, { toolId });
    await expectAppError(
      asOwner.mutation(api.tools.update, { toolId, ...drill, name: "Revived" }),
      "NOT_FOUND",
    );
    await expectAppError(
      asOwner.mutation(api.tools.setLending, { toolId, enabled: true }),
      "NOT_FOUND",
    );
  });
});

describe("tools.setLending", () => {
  it("pauses and resumes, hiding paused tools from browse", async () => {
    const { t, as } = await world();
    const toolId = await createAsOwner(t);
    const asOwner = t.withIdentity(identityFor("user_owner"));
    await asOwner.mutation(api.tools.setLending, { toolId, enabled: false });
    expect((await as("user_other").query(api.tools.browse, page)).page).toEqual(
      [],
    );
    await asOwner.mutation(api.tools.setLending, { toolId, enabled: true });
    expect(
      (await as("user_other").query(api.tools.browse, page)).page,
    ).toHaveLength(1);
    expect(await auditActions(t, "tool", toolId)).toEqual([
      "tool.created",
      "tool.lending_paused",
      "tool.lending_resumed",
    ]);
  });

  it("refuses another user's listing", async () => {
    const { t, as } = await world();
    const toolId = await createAsOwner(t);
    await expectAppError(
      as("user_other").mutation(api.tools.setLending, {
        toolId,
        enabled: false,
      }),
      "NOT_FOUND",
    );
  });
});

describe("tools.browse", () => {
  it("requires sign-in", async () => {
    const { t } = await world();
    await expectAppError(t.query(api.tools.browse, page), "UNAUTHENTICATED");
  });

  it("filters by category and flags own tools and trusted owners", async () => {
    const { t, as, otherId } = await world();
    await createAsOwner(t);
    await insertTool(t, otherId, { name: "Tent", category: "camping" });

    const all = await as("user_other").query(api.tools.browse, page);
    expect(all.page.map((tool) => tool.name).sort()).toEqual([
      "Cordless drill",
      "Tent",
    ]);

    const camping = await as("user_other").query(api.tools.browse, {
      ...page,
      category: "camping",
    });
    expect(camping.page).toHaveLength(1);
    expect(camping.page[0]).toMatchObject({
      name: "Tent",
      isOwn: true,
      ownerIsTrusted: false,
    });

    const power = await as("user_other").query(api.tools.browse, {
      ...page,
      category: "power_tools",
    });
    expect(power.page[0]).toMatchObject({ isOwn: false, ownerIsTrusted: true });
    expect(Object.keys(power.page[0] ?? {})).not.toContain("ownerId");
  });

  it("caps the page size", async () => {
    const { t, as, ownerId } = await world();
    for (let i = 0; i < 55; i++)
      await insertTool(t, ownerId, { name: `Tool ${i}` });
    const result = await as("user_other").query(api.tools.browse, {
      paginationOpts: { numItems: 500, cursor: null },
    });
    expect(result.page).toHaveLength(50);
  });
});

describe("tools.mine and tools.getMine", () => {
  it("lists only the caller's live listings with activity flags", async () => {
    const { t, as, ownerId, otherId } = await world();
    const toolId = await createAsOwner(t);
    await insertTool(t, ownerId, { name: "Gone", archivedAt: Date.now() });
    await insertTool(t, otherId, { name: "Not mine" });
    await insertPendingRequest(t, toolId, ownerId, otherId);

    const mine = await as("user_owner").query(api.tools.mine, page);
    expect(mine.page).toHaveLength(1);
    expect(mine.page[0]).toMatchObject({
      name: "Cordless drill",
      hasPendingRequests: true,
      hasOutstandingLoan: false,
    });
  });

  it("hides another user's listing from getMine", async () => {
    const { t, as } = await world();
    const toolId = await createAsOwner(t);
    await expectAppError(
      as("user_other").query(api.tools.getMine, { toolId }),
      "NOT_FOUND",
    );
  });
});
