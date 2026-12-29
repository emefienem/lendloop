// Creates or deletes the two Clerk users the Playwright tests sign in as.
//
//   npm run e2e:users            create them (idempotent) and write .env.e2e.local
//   npm run e2e:users -- delete  delete them from Clerk and remove .env.e2e.local
//
// Development instances only: refuses a live secret key. The emails use
// Clerk's `+clerk_test` test mode, so they never receive mail and sign in with
// the fixed code 424242; the users have no password. CLERK_SECRET_KEY is read
// from .env.local and never printed. .env.e2e.local is git-ignored (.env*).
//
// Their LendLoop rows (and anything the tests create) live in the local
// Convex deployment; `npx convex run devTools:clearE2eData` removes those.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const USERS = {
  lender: {
    email: "lendloop-e2e-lender+clerk_test@example.com",
    firstName: "E2E",
    lastName: "Lender",
  },
  borrower: {
    email: "lendloop-e2e-borrower+clerk_test@example.com",
    firstName: "E2E",
    lastName: "Borrower",
  },
} as const;
const ENV_FILE = ".env.e2e.local";

function readEnv(file: string): Record<string, string> {
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => /^[A-Z0-9_]+=/.test(line))
      .map((line) => [
        line.slice(0, line.indexOf("=")),
        line.slice(line.indexOf("=") + 1),
      ]),
  );
}

const secretKey = readEnv(".env.local").CLERK_SECRET_KEY ?? "";
if (!secretKey.startsWith("sk_test_")) {
  throw new Error(
    "CLERK_SECRET_KEY in .env.local must be a development (sk_test_) key.",
  );
}
// Clerk Backend API, called directly so the script needs no extra package.
type ClerkUser = { id: string; first_name: string; last_name: string };

async function clerkApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`https://api.clerk.com/v1${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${secretKey}`,
      "content-type": "application/json",
    },
  });
  if (!response.ok) {
    throw new Error(
      `Clerk API ${init.method ?? "GET"} ${path}: ${response.status}`,
    );
  }
  return (await response.json()) as T;
}

/** The user with exactly this email address, if any. */
async function find(email: string): Promise<ClerkUser | null> {
  const users = await clerkApi<ClerkUser[]>(
    `/users?email_address=${encodeURIComponent(email)}`,
  );
  return users[0] ?? null;
}

if (process.argv[2] === "delete") {
  for (const [role, user] of Object.entries(USERS)) {
    const existing = await find(user.email);
    if (existing) await clerkApi(`/users/${existing.id}`, { method: "DELETE" });
    console.log(`${role}: ${existing ? "deleted" : "not found"}`);
  }
  if (existsSync(ENV_FILE)) rmSync(ENV_FILE);
  console.log(`Removed ${ENV_FILE}.`);
} else {
  const lines = [
    "# Written by `npm run e2e:users`. Git-ignored. Clerk development",
    "# instance test users; sign-in code is Clerk's fixed test code.",
  ];
  for (const [role, user] of Object.entries(USERS)) {
    const existing = await find(user.email);
    const created =
      existing ??
      (await clerkApi<ClerkUser>("/users", {
        method: "POST",
        body: JSON.stringify({
          email_address: [user.email],
          first_name: user.firstName,
          last_name: user.lastName,
          skip_password_requirement: true,
        }),
      }));
    console.log(`${role}: ${existing ? "already exists" : "created"}`);
    lines.push(`E2E_${role.toUpperCase()}_EMAIL=${user.email}`);
    lines.push(
      `E2E_${role.toUpperCase()}_NAME=${created.first_name} ${created.last_name}`,
    );
  }
  writeFileSync(ENV_FILE, lines.join("\n") + "\n");
  console.log(`Wrote ${ENV_FILE}.`);
}
