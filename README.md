# LendLoop

A neighbourhood tool-lending app. Members list tools they own, request what they need for specific dates, and track every loan until it comes home. Owners approve or decline requests; administrators remove listings, mark trusted lenders and recover failed automation. Notifications and overdue reminders run through n8n, connected to the app by signed webhooks in both directions.

Built with Next.js 16 (App Router), React 19, TypeScript (strict), Clerk, Convex, n8n, Tailwind CSS 4 and shadcn/ui. Design decisions, business rules and verification results are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

- [Features](#features)
- [Architecture](#architecture)
- [Run it locally](#run-it-locally)
- [Environment variables](#environment-variables)
- [Scripts and tests](#scripts-and-tests)
- [Production notes](#production-notes)
- [Known limitations](#known-limitations)
- [Troubleshooting](#troubleshooting)

## Features

- **Listings.** Name, category, condition and description; owners pause lending or archive a listing. Visitors see names and categories only.
- **Requests.** Borrowers pick dates (up to 30 days, starting within 180 days) and add a note. Overlapping requests from the same borrower, requests for booked dates and requests for your own tool are refused. Limits: 10 pending requests per borrower, 20 per hour.
- **Approval.** Approving creates the loan and declines every other pending request for overlapping dates, in one transaction; two simultaneous approvals cannot both succeed.
- **Loans.** Upcoming, ongoing and overdue are derived from the dates; the lender marks a loan returned; the borrower can cancel before it starts.
- **Admin.** All loans, listing search and removal, trusted-lender badges, the audit log, and an Automation page to inspect failed events and n8n errors and retry them (bounded and audited).
- **Automation (n8n).** Request created, approved, declined and cancelled notifications, delivered from a transactional outbox with retries, and a daily overdue reminder (at most one per loan per day). Delivery is a mock channel recorded in Convex; see [Production notes](#production-notes).
- **Security.** Every Convex function that touches private data authorizes the caller itself (the only public one returns listing names and categories); identities come only from verified Clerk tokens; HMAC-signed webhooks with replay windows and an idempotency ledger; a per-request nonce Content-Security-Policy; audit trail for every sensitive action.
- **Accessibility.** Keyboard-operable throughout, skip link, labelled form errors with focus on the first invalid field, AA contrast, responsive down to 375 px.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js pages<br/>React + Convex client]
  end
  subgraph Next["Next.js server"]
    Proxy[proxy.ts<br/>Clerk session + CSP nonce]
    Pages[Server components<br/>auth.protect on every app page]
  end
  Clerk[(Clerk)]
  subgraph Convex
    Fns[Queries & mutations<br/>authorization in every function]
    DB[(Database<br/>incl. outbox + ledger)]
    Disp[dispatch action<br/>+ crons]
    HTTP[HTTP actions<br/>/automation/*]
  end
  subgraph n8n
    WReq[lendloop-request-notification]
    WRem[lendloop-overdue-reminders<br/>daily 09:07]
    WErr[lendloop-error-handler]
  end

  UI -- sign in --> Clerk
  UI -- page requests --> Proxy --> Pages
  UI -- WebSocket + Clerk JWT --> Fns
  Fns --> DB
  DB --> Disp
  Disp -- "signed webhook (HMAC)" --> WReq
  WReq -- "signed claim / result" --> HTTP
  WRem -- "signed list / claim / result" --> HTTP
  WReq -. on failure .-> WErr
  WRem -. on failure .-> WErr
  WErr -- "signed error report" --> HTTP
  HTTP --> DB
```

How a notification is delivered exactly once:

```mermaid
sequenceDiagram
  participant U as Borrower
  participant C as Convex
  participant N as n8n
  U->>C: requests.create (mutation)
  Note over C: request + outbox event written<br/>in one transaction
  C->>N: POST webhook {key, type} (signed, retried with backoff)
  N->>C: POST /automation/claim (signed)
  C-->>N: claimToken + notification content (or "already completed")
  N->>N: send (mock channel)
  N->>C: POST /automation/result (signed, with claimToken)
  Note over C: event completed, and a repeat or late result is rejected
```

Convex is the source of truth: n8n holds no state of its own, so duplicates, retries and replays are absorbed by the claim ledger in Convex. Failed events are visible and retryable from **Admin → Automation**.

## Run it locally

Everything runs on your machine: a local Convex backend (no Convex account needed), n8n in Docker, and the Next.js dev server. Only Clerk is a hosted service (a free development instance).

### Prerequisites

- **Node.js 22.17 or newer** (see `.nvmrc`) and npm 11.
- **Docker** with Compose: Docker Desktop, or Colima on macOS (`brew install colima docker docker-compose && colima start`).
- **A Clerk account** (free) for authentication.
- `openssl` (preinstalled on macOS and most Linux distributions) to generate secrets.
- **Google Chrome**, only for the end-to-end tests.

Ports used: 3000 (Next.js), 3210 and 3211 (Convex), 6790 (Convex dashboard), 5678 (n8n, bound to 127.0.0.1).

With Colima, keep the project under your home directory: Colima shares only that with its VM, and n8n reads the workflow files through a bind mount.

### 1. Install

Until the pull request is merged, the code is on the `feature/lendloop-take-home` branch (`main` has only the initial commit), so clone that branch:

```bash
git clone --branch feature/lendloop-take-home https://github.com/emefienem/lendloop.git
```

After the merge, a plain `git clone https://github.com/emefienem/lendloop.git` is enough.

```bash
cd lendloop && npm ci
```

Use `npm ci`, not `npm install`: it installs exactly what `package-lock.json` lists, including the platform-specific build tools.

### 2. Create a Clerk application

1. In the [Clerk dashboard](https://dashboard.clerk.com), create an application with **Email** sign-in (Google is optional).
2. **Configure → Sessions → Customize session token**, and set the claims to:

   ```json
   {
     "name": "{{user.full_name}}",
     "email": "{{user.primary_email_address}}",
     "email_verified": "{{user.email_verified}}"
   }
   ```

   Convex reads the member's name and verified email from these claims. Without them, accounts are created as "LendLoop member" with no email, and requesting a tool is refused with "Verify your email address before requesting a tool."

3. **Configure → Integrations → Convex**: activate it and copy the **Frontend API URL** (like `https://your-app-12.clerk.accounts.dev`). Convex uses Clerk's standard session token with audience `convex`; no JWT template is needed.
4. **Configure → API keys**: copy the publishable key (`pk_test_…`) and secret key (`sk_test_…`).

### 3. Configure the app

```bash
cp .env.example .env.local
```

Edit `.env.local` and set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from step 2. Leave the rest as they are; the Convex lines are rewritten in the next step. `.env.local` is git-ignored.

### 4. Start Convex

In a terminal of its own (it keeps running):

```bash
npx convex dev
```

If it asks, choose to run Convex **locally without an account**. It downloads the local backend the first time, writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local`, and then reports that environment variables are missing. That is expected: set them now, from a **second terminal**, while `convex dev` keeps running. Generate the two HMAC secrets first and keep them for step 5:

```bash
openssl rand -hex 32
```

```bash
openssl rand -hex 32
```

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app-12.clerk.accounts.dev
```

```bash
npx convex env set N8N_REQUEST_WEBHOOK_URL http://localhost:5678/webhook/lendloop-request-notification
```

```bash
npx convex env set N8N_OUTBOUND_SECRET paste-the-first-secret
```

```bash
npx convex env set N8N_INBOUND_SECRET paste-the-second-secret
```

`convex dev` picks up each change; "Hit an error while pushing: Environment variables have changed during push" may appear in between and is retried automatically. It finishes with "Convex functions ready!". Leave it running. Paste the Frontend API URL exactly as Clerk shows it (`https://…clerk.accounts.dev`, nothing after it).

### 5. Start n8n

```bash
cp .env.n8n.example .env.n8n
```

Put the **same two secrets** in `.env.n8n` (git-ignored), then start the container and install the workflows:

```bash
docker compose up -d
```

```bash
npm run n8n:setup
```

(With the standalone Compose tool, use `docker-compose up -d`; the setup script detects either.) `n8n:setup` imports and publishes the three workflows, restarts n8n and waits until the webhook is live. It is safe to re-run, for example after changing a workflow file or after an interrupted run: it replaces only the three LendLoop workflows (by their fixed IDs `LendLoopErrors`, `LendLoopReqNotif`, `LendLoopReminder`) and publishes them, and leaves any other workflow on the instance untouched. Edits made to those three in the n8n editor are overwritten, so make changes in `n8n/workflows/*.json`.

Check that both directions are signed and verified correctly:

```bash
npm run check:hmac
```

It should end with "All checks passed." The n8n editor is at <http://localhost:5678> if you want to look at the workflows; it asks you to create a local owner account the first time, which the integration itself does not need.

### 6. Start the app

```bash
npm run dev
```

Open <http://localhost:3000>, sign up and you land on the dashboard.

### 7. Make yourself an administrator

Roles are changed only from the CLI, never from the app. After signing in once, copy your user ID from the Clerk dashboard (**Users**, like `user_2abc…`) and run:

```bash
npx convex run users:setRole '{"clerkUserId":"user_2abc...","role":"admin"}'
```

Reload the app; an **Admin** link appears.

### Try the automation

- Request someone else's tool (use a second account): the owner's notification is recorded and the event shows as completed in **Admin → Automation**.
- Overdue reminders need a loan that is already overdue. `npx convex run devTools:seedOverdueLoan '{"daysOverdue":3}'` creates one between two clearly labelled demo users, and the n8n workflow's **Run now (manual recovery)** trigger, or its 09:07 schedule, sends the reminder. `npx convex run devTools:clearDemoData` removes all demo data. These commands only run against a local deployment.
- `npx convex run devTools:seedFailedEvent` creates a failed event to try the admin **Retry**.

## Environment variables

Each value lives only where it is used. See `.env.example` for the annotated template. Nothing needs re-setting between runs: Convex keeps its variables in the deployment, and `npx convex dev` keeps `.env.local` up to date.

**Needed to start the app locally** (set once during setup, steps 3–5):

| Variable                                                                                                                                                               | Where                     | Set by                    | Purpose                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`                                                                                                                                    | `.env.local`              | you (step 3)              | Clerk publishable key; its Frontend API host is also allowed by the CSP                                                      |
| `CLERK_SECRET_KEY`                                                                                                                                                     | `.env.local`              | you (step 3)              | Clerk secret key (server only)                                                                                               |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL`, `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`, `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL` | `.env.local`              | the template (keep as is) | `/sign-in`, `/sign-up`, `/dashboard`, `/dashboard`                                                                           |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL`                                                                                           | `.env.local`              | `npx convex dev` (step 4) | Which deployment the CLI targets; the client URL (`http://127.0.0.1:3210`) and HTTP actions origin (`http://127.0.0.1:3211`) |
| `CLERK_JWT_ISSUER_DOMAIN`                                                                                                                                              | Convex                    | you (step 4)              | Clerk Frontend API URL; Convex accepts tokens only from this issuer                                                          |
| `N8N_REQUEST_WEBHOOK_URL`                                                                                                                                              | Convex                    | you (step 4)              | Where the outbox posts request events (`http://localhost:5678/webhook/lendloop-request-notification`)                        |
| `N8N_OUTBOUND_SECRET`                                                                                                                                                  | Convex **and** `.env.n8n` | you (steps 4–5)           | Signs Convex → n8n webhooks; same value in both places                                                                       |
| `N8N_INBOUND_SECRET`                                                                                                                                                   | Convex **and** `.env.n8n` | you (steps 4–5)           | Verifies n8n → Convex calls; same value in both places                                                                       |
| `LENDLOOP_CONVEX_SITE_URL`                                                                                                                                             | `docker-compose.yml`      | already set               | Convex HTTP actions as seen from the container (`http://host.docker.internal:3211`)                                          |

The four Convex variables are declared in `convex/convex.config.ts`, so the deployment refuses to start until they are set. n8n generates and keeps its own encryption key in its data volume.

**Optional:**

| Variable                                                                         | Where                          | Purpose                                                                                                                             |
| -------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `APP_TIMEZONE`                                                                   | Convex                         | IANA zone that defines "today" for loan dates (default `Africa/Lagos`); keep it equal to `GENERIC_TIMEZONE` in `docker-compose.yml` |
| `E2E_LENDER_EMAIL`, `E2E_LENDER_NAME`, `E2E_BORROWER_EMAIL`, `E2E_BORROWER_NAME` | `.env.e2e.local` (git-ignored) | Written by `npm run e2e:users`; only the end-to-end tests read them                                                                 |
| `E2E_BASE_URL`, `E2E_PORT`, `E2E_BROWSER_CHANNEL`                                | shell                          | Point the end-to-end tests at another server, port or browser                                                                       |
| `RACE_ROUNDS`                                                                    | shell                          | Rounds for `npm run check:race` (default 10)                                                                                        |

**For a deployment** (see [Production notes](#production-notes)): the same Convex variables set on the production deployment with `npx convex env set --prod …`, with `CLERK_JWT_ISSUER_DOMAIN` pointing at the Clerk production instance and `N8N_REQUEST_WEBHOOK_URL` at the hosted n8n; the production Clerk keys in the host's environment instead of `.env.local`; `NEXT_PUBLIC_CONVEX_URL` set to the production deployment URL (`npx convex deploy` prints it); and in n8n, `LENDLOOP_CONVEX_SITE_URL` set to the deployment's `.convex.site` URL plus the two HMAC secrets.

## Scripts and tests

| Command                                       | What it does                                                          | Needs                    |
| --------------------------------------------- | --------------------------------------------------------------------- | ------------------------ |
| `npm run dev`                                 | Next.js dev server                                                    | Convex running           |
| `npx convex dev`                              | Local Convex backend, pushes functions on save                        | —                        |
| `npm run n8n:setup`                           | Import and publish the n8n workflows                                  | n8n container            |
| `npm run typecheck` / `lint` / `format:check` | Static checks                                                         | —                        |
| `npm test`                                    | Unit and integration tests (Vitest; Convex functions via convex-test) | —                        |
| `npm run build`                               | Production build                                                      | `.env.local`             |
| `npm run check:hmac`                          | Signed requests against the running n8n and Convex                    | Convex and n8n           |
| `npm run check:race`                          | Two simultaneous approvals on the real backend                        | Convex                   |
| `npm run e2e:users`                           | Create the two Clerk test users (`-- delete` removes them)            | Clerk development keys   |
| `npm run test:e2e`                            | Playwright end-to-end tests in Google Chrome                          | Convex, n8n, `e2e:users` |

The end-to-end tests sign in as two Clerk test-mode users (`+clerk_test@example.com`, fixed code `424242`, no passwords), run the full lend–request–approve–return flow in two browser sessions, check that n8n delivered the notifications, and remove all of their data afterwards. Setup, cleanup rules and what each suite covers are in [docs/ARCHITECTURE.md §7b](docs/ARCHITECTURE.md#7b-test-suites-phase-14).

## Project structure

```text
app/                 Routes: landing, sign-in/up, and (app)/ for signed-in pages
components/          UI: tools, requests, loans, admin, layout, shadcn/ui primitives
convex/              Backend: schema, functions per domain, http.ts (n8n endpoints),
  lib/               pure rules, authorization helpers, HMAC, outbox, validators
lib/                 Client helpers: CSP builder, error messages, date formatting
n8n/workflows/       The three exported workflows (fixed IDs)
scripts/             n8n setup, HMAC and race checks, E2E user management
tests/               unit/, integration/ (convex-test), e2e/ (Playwright)
proxy.ts             Clerk session and per-request CSP
docs/ARCHITECTURE.md Design, rules, threat model and verification log
```

## Production notes

This repository runs locally. To deploy it:

- **Convex**: create a Convex account and project, `npx convex deploy` to a production deployment, and set the same environment variables there (`npx convex env set --prod …`). Local deployments are for development only; they send full error details to clients.
- **Clerk**: use a production instance with its own keys and domain, configure the same session-token claims, and point `CLERK_JWT_ISSUER_DOMAIN` at the production Frontend API URL. The CSP allows that host automatically from the publishable key.
- **Next.js**: deploy anywhere that runs Next.js 16 with middleware (Vercel, a Node server). Every page renders per request because of the CSP nonce. HSTS is sent in production; `upgrade-insecure-requests` is added when Convex is on https.
- **n8n**: run it on a host with HTTPS and set `N8N_REQUEST_WEBHOOK_URL` to its public webhook URL and `LENDLOOP_CONVEX_SITE_URL` to the Convex deployment's `.convex.site` URL. Keep the editor behind authentication.
- **Signing inside n8n**: locally, Code nodes read the HMAC secrets from the environment (`N8N_BLOCK_ENV_ACCESS_IN_NODE=false`), which exposes them to every workflow on the instance. In production, move signing and verification to a small dedicated service (or n8n credentials with a custom node) and keep env access blocked.
- **Replays**: signatures are valid for 5 minutes, so a captured request can be replayed in that window. The claim ledger makes a replay a no-op (`already_completed` or `in_progress`), so it cannot cause a duplicate notification; keep that ledger check in any rewrite.
- **Real delivery**: notifications are recorded by a mock channel in Convex. A real email or SMS provider should be called from n8n with the event key as its idempotency key, since a crash between sending and recording could otherwise send twice.
- **Rate limiting**: request creation is limited per borrower in Convex. Add per-IP limiting at the edge for the public page and the webhook endpoints.
- **Operations**: watch **Admin → Automation** (or alert on its failed count), back up the Convex deployment, and keep n8n execution history long enough to investigate failures.
- **Time zone**: "today" is `APP_TIMEZONE` (default Africa/Lagos) and the reminder schedule uses n8n's `GENERIC_TIMEZONE`; keep them the same.
- **Dev tools**: the `devTools` functions refuse to run on a non-local deployment; you can also delete `convex/devTools.ts` from a production branch.

## How these instructions were verified

The setup steps were followed literally in a fresh clone (with Phase 15's files added), with its own new Convex deployment, a new n8n container and volume, and no `.env.local`, `node_modules` or `.convex`. That run found and fixed two real problems (n8n's health check answering before its database migrations finish, and Colima not sharing folders outside the home directory).

Tested that way: `npm ci`; the Convex first run, environment variables and "functions ready"; `.env.n8n`, `docker compose up`, `npm run n8n:setup` on a brand-new n8n and on an instance with other workflows (re-runs and an interrupted earlier run included); `npm run check:hmac`; `npm run dev`; real sign-ins and the full lending flow with n8n delivery (all 13 end-to-end tests); the step 7 admin command; typecheck, lint, formatting, the 351 unit and integration tests, `npm run check:race` and the production build.

Not tested that way:

- **Creating the Clerk application** (step 2): the clone reused an existing Clerk development application that already had the session-token claims and the Convex integration. The dashboard menu paths in step 2 were not re-checked against the current Clerk dashboard and may have moved.
- **The interactive first run of `npx convex dev`**: the check ran non-interactively, where the CLI picks a local deployment by itself. In a terminal it may ask first; choose to run locally without an account.
- **Signing up through the UI**: the tests sign in existing Clerk test users; new sign-ups use the same session token.
- **`docker compose` as a Docker plugin**: the machine used has the standalone `docker-compose`; `n8n:setup` detects either.
- **Linux and Windows**: tested on macOS with Colima only.

- Notifications go to a mock channel, not real email or SMS.
- One time zone for the whole app.
- No in-app messaging, photos, deposits or ratings.
- Not tested with screen readers, Google sign-in end to end, Clerk's sign-up bot challenge, or browsers other than Chrome. See [docs/ARCHITECTURE.md §7a–7b](docs/ARCHITECTURE.md#7a-content-security-policy-and-accessibility-built-and-verified-in-phase-13).
- The end-to-end suite needs the local stack, so it is not run in CI.

## Troubleshooting

| Symptom                                                                      | Cause and fix                                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign-in loops back to the sign-in page                                       | Your computer's clock is off by more than a minute; Clerk rejects the session token (`session-token-nbf` in the server log). Turn on automatic time.                                                    |
| "Your session wasn't accepted." after signing in                             | Convex rejected the Clerk token: `CLERK_JWT_ISSUER_DOMAIN` (`npx convex env get CLERK_JWT_ISSUER_DOMAIN`) must be exactly the Frontend API URL, and Clerk's Convex integration must be active (step 2). |
| Name shows as "LendLoop member" and requests say "Verify your email address" | The session-token claims from step 2 are missing. Add them, then sign out and in again.                                                                                                                 |
| `npm run n8n:setup` says the container cannot see `n8n/workflows`            | The bind mount is empty: with Colima, move the project under your home directory (or add its folder to Colima's mounts).                                                                                |
| `Missing secretKey` or `pk_test_replace_me` errors                           | `.env.local` still has the template values (step 3). Restart `npm run dev` after editing it.                                                                                                            |
| `convex dev` says environment variables are missing                          | Expected on first run; set them from another terminal (step 4).                                                                                                                                         |
| `npx convex env set` or `npx convex run` cannot connect                      | The local backend only runs while `npx convex dev` is running.                                                                                                                                          |
| `convex dev` says port 3210 is already in use                                | A local backend from an earlier `convex dev` that was killed is still running. Find it with `lsof -iTCP:3210 -sTCP:LISTEN` and stop that process.                                                       |
| `npm run check:hmac` fails with 401                                          | The secrets in `.env.n8n` differ from `npx convex env list`. After changing `.env.n8n`, run `docker compose up -d` again so the container picks them up.                                                |
| n8n cannot reach Convex (`ECONNREFUSED host.docker.internal`)                | Convex must listen on port 3211 (the default). On Linux and Colima the `host-gateway` mapping in `docker-compose.yml` provides `host.docker.internal`.                                                  |
| The webhook returns 404 after editing a workflow                             | Importing unpublishes a workflow; run `npm run n8n:setup` again.                                                                                                                                        |
| Styles look stale after switching branches                                   | Turbopack's cache: stop `npm run dev`, delete `.next`, start it again.                                                                                                                                  |
| `Cannot find native binding` from Vitest or the build                        | Optional platform packages are missing (an npm bug when the lockfile is changed with `npm install`); restore `package-lock.json` from Git and run `npm ci`.                                             |
