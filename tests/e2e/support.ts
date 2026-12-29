import { readFileSync } from "node:fs";
import { clerk } from "@clerk/testing/playwright";
import { expect, type Page } from "@playwright/test";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

// Shared setup for the Playwright tests. Users come from `npm run e2e:users`
// (Clerk development instance, +clerk_test emails, no passwords).

/** Loads .env.local and .env.e2e.local into process.env (without overriding). */
export function loadEnv(): void {
  for (const file of [".env.local", ".env.e2e.local"]) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      if (file === ".env.e2e.local") {
        throw new Error(
          "Missing .env.e2e.local: run `npm run e2e:users` first.",
        );
      }
      throw new Error(`Missing ${file}.`);
    }
    for (const line of text.split("\n")) {
      const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
      if (match && process.env[match[1]!] === undefined) {
        process.env[match[1]!] = match[2]!;
      }
    }
  }
}

export type Role = "lender" | "borrower";

export function e2eUser(role: Role): { email: string; name: string } {
  const prefix = `E2E_${role.toUpperCase()}`;
  const email = process.env[`${prefix}_EMAIL`];
  const name = process.env[`${prefix}_NAME`];
  if (!email || !name) throw new Error(`${prefix}_EMAIL/NAME not set`);
  return { email, name };
}

/** Signs in through Clerk's email-code flow (test code 424242). */
export async function signIn(page: Page, role: Role): Promise<void> {
  const { name, email } = e2eUser(role);
  await page.goto("/");
  await clerk.signIn({
    page,
    signInParams: { strategy: "email_code", identifier: email },
  });
  await page.goto("/dashboard");
  await expect(
    page.getByRole("heading", { name: `Welcome, ${name}` }),
  ).toBeVisible();
}

// Local-only Convex access for setup and assertions, with the deployment's
// admin key (git-ignored .convex/local; never printed).
function adminClient(): ConvexHttpClient {
  const config = JSON.parse(
    readFileSync(".convex/local/default/config.json", "utf8"),
  ) as { adminKey: string; ports: { cloud: number } };
  const client = new ConvexHttpClient(
    `http://127.0.0.1:${config.ports.cloud}`,
  ) as ConvexHttpClient & { setAdminAuth(token: string): void };
  client.setAdminAuth(config.adminKey);
  return client;
}

const clearE2eData = makeFunctionReference<
  "mutation",
  { emails: string[] },
  { deleted: number }
>("devTools:clearE2eData");
const e2eEvents = makeFunctionReference<
  "query",
  { ownerEmail: string; toolName: string },
  { type: string; status: string; sent: boolean }[]
>("devTools:e2eEvents");

export async function clearTestData(): Promise<number> {
  const { deleted } = await adminClient().mutation(clearE2eData, {
    emails: [e2eUser("lender").email, e2eUser("borrower").email],
  });
  return deleted;
}

export async function eventsFor(toolName: string) {
  return await adminClient().query(e2eEvents, {
    ownerEmail: e2eUser("lender").email,
    toolName,
  });
}

/** A calendar date `offset` days from today in the app's time zone. */
export function dayFromToday(offset: number): string {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
  }).format(new Date());
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
