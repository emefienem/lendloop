import { clerkSetup } from "@clerk/testing/playwright";
import { clearTestData, loadEnv } from "./support";

export default async function globalSetup(): Promise<void> {
  loadEnv();
  // Fetches a Clerk testing token (development instances only) so automated
  // sign-ins are not treated as bots.
  await clerkSetup({
    publishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    secretKey: process.env.CLERK_SECRET_KEY,
  });
  // Start from a clean slate if an earlier run was interrupted.
  await clearTestData();
}
