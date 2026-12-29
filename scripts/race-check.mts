// Live concurrency check: two approvals of overlapping requests for the same
// tool, sent at the same moment to the running local Convex backend, must end
// with exactly one loan. convex-test runs mutations in-process, so only this
// exercises Convex's real optimistic concurrency control.
//
//   npm run check:race            (needs `npx convex dev` running)
//
// The approvals are the public requests.approve mutation, called over HTTP
// as the demo lender using the local deployment's admin key (what
// `npx convex run --identity` does). The key is read from .convex/local
// (git-ignored) and never printed. Demo data comes from convex/devTools.ts,
// which refuses to run on a cloud deployment, and is removed afterwards even
// if a round fails.

import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

const ROUNDS = Number(process.env.RACE_ROUNDS ?? 10);
const config = JSON.parse(
  readFileSync(".convex/local/default/config.json", "utf8"),
) as { adminKey: string; ports: { cloud: number } };
const url = `http://127.0.0.1:${config.ports.cloud}`;

// setAdminAuth is marked internal in the Convex client; it is what the CLI
// uses for --identity.
type AdminClient = ConvexHttpClient & {
  setAdminAuth(token: string, actingAs?: Record<string, string>): void;
};
function client(actingAs?: Record<string, string>): ConvexHttpClient {
  const c = new ConvexHttpClient(url) as AdminClient;
  c.setAdminAuth(config.adminKey, actingAs);
  return c;
}

const seedRace = makeFunctionReference<
  "mutation",
  Record<string, never>,
  { lenderTokenIdentifier: string; requestIds: string[] }
>("devTools:seedApprovalRace");
const raceState = makeFunctionReference<
  "query",
  { requestIds: string[] },
  { statuses: string[]; loans: number }
>("devTools:raceState");
const clearDemoData = makeFunctionReference<
  "mutation",
  Record<string, never>,
  { deleted: number }
>("devTools:clearDemoData");
const approve = makeFunctionReference<
  "mutation",
  { requestId: string },
  string
>("requests:approve");

const admin = client();
let failures = 0;
try {
  for (let round = 1; round <= ROUNDS; round++) {
    const seed = await admin.mutation(seedRace, {});
    const lender = {
      issuer: "lendloop-demo",
      subject: "demo_lender",
      tokenIdentifier: seed.lenderTokenIdentifier,
    };
    // One client per approval so the two HTTP requests are independent.
    const results = await Promise.allSettled(
      seed.requestIds.map((requestId) =>
        client(lender).mutation(approve, { requestId }),
      ),
    );
    const state = await admin.query(raceState, { requestIds: seed.requestIds });
    const approved = results.filter((r) => r.status === "fulfilled").length;
    const refusal = results.find((r) => r.status === "rejected");
    const refusedWithConflict =
      refusal !== undefined && /CONFLICT/.test(String(refusal.reason));
    const pass =
      approved === 1 &&
      state.loans === 1 &&
      [...state.statuses].sort().join(",") === "approved,declined" &&
      refusedWithConflict;
    if (!pass) failures += 1;
    console.log(
      `${pass ? "PASS" : "FAIL"}  round ${round}: ${approved} approved, ${state.loans} loan, ` +
        `statuses ${state.statuses.join("/")}, other approval ${refusedWithConflict ? "refused (CONFLICT)" : "NOT refused with CONFLICT"}`,
    );
    await admin.mutation(clearDemoData, {});
  }
} finally {
  const { deleted } = await admin.mutation(clearDemoData, {});
  console.log(`clearDemoData removed ${deleted} leftover records.`);
}

if (failures > 0) {
  console.error(`\n${failures} of ${ROUNDS} rounds failed.`);
  process.exit(1);
}
console.log(`\nAll ${ROUNDS} rounds passed.`);
