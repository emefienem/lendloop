// Imports and publishes LendLoop's three n8n workflows into the local n8n
// container (docker-compose.yml), then restarts n8n and waits until the
// request-notification webhook is registered.
//
//   npm run n8n:setup
//
// Safe to re-run (also after an interrupted run): importing replaces only
// these three workflows, by their fixed IDs, and other workflows on the
// instance are left untouched. Edits made to these three in the n8n editor
// are overwritten; change n8n/workflows/*.json instead.
// `n8n import:workflow` unpublishes what it imports, so every import is
// followed by `n8n publish:workflow`, and n8n only picks up published
// workflows on start, hence the restart. The error handler goes first
// because the other two name it as their error workflow.

import { execFileSync } from "node:child_process";

const WORKFLOWS = [
  { file: "error-handler.json", id: "LendLoopErrors" },
  { file: "request-notification.json", id: "LendLoopReqNotif" },
  { file: "overdue-reminders.json", id: "LendLoopReminder" },
] as const;
const N8N = "http://127.0.0.1:5678";
const WEBHOOK = `${N8N}/webhook/lendloop-request-notification`;

/** `docker compose` (plugin) or the older standalone `docker-compose`. */
function composeCommand(): string[] {
  try {
    execFileSync("docker", ["compose", "version"], { stdio: "ignore" });
    return ["docker", "compose"];
  } catch {
    return ["docker-compose"];
  }
}

const [bin, ...base] = composeCommand();
function compose(...args: string[]): string {
  try {
    return execFileSync(bin!, [...base, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: unknown; stderr?: unknown };
    // n8n prints its errors on stdout; drop its license-check noise.
    const output = `${String(stdout ?? "")}\n${String(stderr ?? error)}`
      .split("\n")
      .filter((line) => line.trim() && !line.startsWith("[license SDK]"))
      .join("\n");
    throw new Error(`${[bin, ...base, ...args].join(" ")} failed:\n${output}`);
  }
}

async function waitFor(what: string, check: () => Promise<boolean>) {
  for (let i = 0; i < 60; i++) {
    if (await check().catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// /healthz answers 200 while a fresh n8n is still migrating its database;
// /healthz/readiness only once it is ready. Running the CLI before that
// starts a second, conflicting migration.
const healthy = async () => (await fetch(`${N8N}/healthz/readiness`)).ok;

if (!compose("ps", "--services", "--status", "running").includes("n8n")) {
  throw new Error(
    "The n8n container is not running. Start it with `docker compose up -d`.",
  );
}
await waitFor("n8n to start", healthy);

// docker-compose.yml mounts ./n8n/workflows at /workflows. Colima (and some
// Docker setups) share only the home directory with the VM, so a project
// elsewhere mounts as an empty folder.
const mounted = compose("exec", "-T", "n8n", "ls", "/workflows");
const missing = WORKFLOWS.filter(({ file }) => !mounted.includes(file));
if (missing.length > 0) {
  throw new Error(
    `The container cannot see n8n/workflows (missing ${missing.map((w) => w.file).join(", ")}). ` +
      "With Colima, keep the project under your home directory, or add its folder to Colima's mounts.",
  );
}

for (const { file, id } of WORKFLOWS) {
  compose(
    "exec",
    "-T",
    "n8n",
    "n8n",
    "import:workflow",
    `--input=/workflows/${file}`,
  );
  compose("exec", "-T", "n8n", "n8n", "publish:workflow", `--id=${id}`);
  console.log(`Imported and published ${file} (${id}).`);
}

compose("restart", "n8n");
await waitFor("n8n to restart", healthy);
// A registered webhook answers an unsigned request with 401; an unknown one
// with 404. n8n reports healthy a few seconds before webhooks are ready.
await waitFor("the request-notification webhook", async () => {
  const response = await fetch(WEBHOOK, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return response.status === 401;
});
console.log(`n8n is ready: ${WEBHOOK} is registered.`);
