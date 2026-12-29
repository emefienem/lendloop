import { clearTestData, loadEnv } from "./support";

/** Removes everything the test users created in the local Convex deployment. */
export default async function globalTeardown(): Promise<void> {
  loadEnv();
  await clearTestData();
}
