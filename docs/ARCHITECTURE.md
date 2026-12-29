# LendLoop: Architecture and Implementation Plan

Status: Phase 1 complete (second review incorporated). Phase 2 sets up the project; no business features yet.

## 1. System

```mermaid
flowchart LR
  B[Browser] --> N[Next.js App Router]
  B <--> C[Convex]
  B --> K[Clerk]
  K -- signed JWT --> C
  C -- "HMAC webhook (internal action)" --> W[n8n in Docker]
  W -- "HMAC claim / result / overdue / error" --> H[Convex HTTP actions]
  H --> C
```

Notifications are delivered to a mock channel: when n8n reports a successful send, Convex records it in `mockNotifications` (section 6). There is no external delivery service.

Outbound webhooks are sent by a Convex **internal action**. Convex HTTP actions only receive requests, so they handle the n8n-to-Convex direction.

**Local setup:** a local Convex deployment (API on 3210, HTTP actions on 3211) with n8n in Docker on 5678. Convex calls `localhost:5678`; n8n calls `host.docker.internal:3211`. No tunnel is needed (verified in Phase 9). Docker Desktop (macOS, Windows) provides `host.docker.internal`; on Linux and Colima, Compose adds `extra_hosts: host.docker.internal:host-gateway`. If the local backend listens only on loopback, Linux will need host networking instead. A cloud Convex deployment could not reach n8n on a laptop without one.

## 2. Versions (installed and verified in Phase 2, 28 Dec 2026)

Exact versions are in `package-lock.json`; this table records why each was chosen.

| Package                                 | Installed                      | Note                                                                                                                                                                                                |
| --------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node                                    | 22.17 (`>=22.12`)              | Vitest 5 needs `^22.12`                                                                                                                                                                             |
| next / react / react-dom                | 16.5.3 / 19.3.1 / 19.3.1       | Route protection lives in `proxy.ts`                                                                                                                                                                |
| convex                                  | 1.52.0                         | Peer range covers React 19.3                                                                                                                                                                        |
| @clerk/nextjs                           | 7.15.3                         | Peer range covers Next 16.5 and React 19.3                                                                                                                                                          |
| tailwindcss                             | 4.3.3                          | Version chosen by `create-next-app` 16.5.3, with `@tailwindcss/turbopack`                                                                                                                           |
| shadcn/ui                               | CLI 4.24.1, `radix-nova` style | Radix primitives; `cn` package for class merging; CLI is a dev dependency (only its CSS is imported)                                                                                                |
| typescript                              | 6.0.3                          | 7.1 is newer, but typescript-eslint 8.78 requires `<6.1`                                                                                                                                            |
| eslint                                  | 9.39.5                         | ESLint 10's dependencies (`hashery`, `hookified`) require Node `>=22.18`; 9.x runs on 22.17 with no engine warnings                                                                                 |
| typescript-eslint                       | 8.78.0                         | Type-aware rules (`no-floating-promises`, `no-misused-promises`)                                                                                                                                    |
| @convex-dev/eslint-plugin               | 6.0.1                          | `require-args-validator` and `require-access-control` as errors. Its pinned typescript-eslint 8.58 pulled a vulnerable `minimatch`; an npm `overrides` entry aligns it to 8.78.0 (0 audit findings) |
| vitest / convex-test / @edge-runtime/vm | 5.1.2 / 0.0.76 / 5.0.0         | `unit` (node) and `integration` (edge-runtime) projects                                                                                                                                             |
| @playwright/test / @clerk/testing       | 1.66.1 / 2.3.22                | End-to-end tests (Phase 14); runs in the installed Google Chrome                                                                                                                                    |
| prettier                                | 3.10.3                         |                                                                                                                                                                                                     |
| n8n                                     | 2.49.9 (`n8nio/n8n:2.49.9`)    | Chosen and tested in Phase 9                                                                                                                                                                        |
| Docker Compose                          | 5.1.4 (standalone)             | This machine has `docker-compose`, not the `docker compose` plugin; the README shows both                                                                                                           |

**Setup decisions.**

- _Cache Components off._ `create-next-app` 16.5 enables `cacheComponents` and `partialPrefetching`. LendLoop reads data through Convex's reactive client, so server caching adds Suspense and dynamic-rendering constraints around Clerk with no benefit. Both are off.
- _Typecheck runs `next typegen` first,_ because `LayoutProps`/`PageProps` are generated globals; a clean clone would otherwise fail.
- _Convex functions are type-checked separately_ with `convex/tsconfig.json`, which has the same strict flags as the app.

## 3. Schema

| Table            | Key fields                                                                                                                                           | Indexes                                               |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| users            | tokenIdentifier, clerkUserId, email, emailVerified, name, role, isTrusted                                                                            | by_token, by_clerk_user                               |
| tools            | ownerId, name, category, condition, description, isLendingEnabled, archivedAt                                                                        | by_owner, by_listed_category                          |
| borrowRequests   | toolId, ownerId, borrowerId, startDate, endDate, message, status, decidedAt                                                                          | by_borrower, by_owner_status, by_tool_status          |
| loans            | toolId, lenderId, borrowerId, requestId, toolSnapshot, startDate, dueDate, returnedAt, status                                                        | by_tool_status, by_status_due, by_lender, by_borrower |
| automationEvents | key, type, requestId, loanId, status, attempts, createdAt, updatedAt, nextAttemptAt, leaseUntil, claimToken, executionId, completedAt, lastErrorCode | by_key, by_status_next, by_status_lease               |
| auditLogs        | actorId, action, targetType, targetId, metadata                                                                                                      | by_target                                             |

`ownerId` on a request is copied from the tool by the server, never accepted from the client.

**Availability** is calculated, not stored: not archived, lending enabled, and no outstanding loan covering the dates. `isLendingEnabled` is the owner's switch.

**Loan status:** `active` means an approved loan that is not yet closed, not that the borrower already holds the tool. The spec also requires `overdue`, so an hourly job sets it, but no rule depends on that job having run. "Upcoming", "Ongoing" and "Overdue" are derived from the dates. `active` and `overdue` both count as outstanding.

## 3a. Convex functions and HTTP endpoints

Every public function takes validated IDs only; caller identity, owner and borrower IDs are derived on the server.

| Module       | Public (authenticated unless noted)                                                                                                                                                                    | Internal (not callable by clients)                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`      | `ensure`, `me`                                                                                                                                                                                         | `setRole` (CLI only, section 4)                                                                                                                                            |
| `tools`      | `listPublic` (unauthenticated, `{name, category}` only), `browse`, `getForRequest`, `mine`, `getMine`, `create`, `update`, `setLending`, `archive`                                                     |                                                                                                                                                                            |
| `requests`   | `create`, `cancel`, `approve`, `decline`, `mine`, `incoming`                                                                                                                                           |                                                                                                                                                                            |
| `loans`      | `active`, `history`, `get`, `markReturned`                                                                                                                                                             | `projectOverdue` (hourly cron)                                                                                                                                             |
| `admin`      | `listLoans`, `listTools`, `searchTools`, `removeTool`, `listUsers`, `setTrusted`, `listAudit`, `automationSummary`, `listAutomationEvents`, `retryEvent`, `listWorkflowErrors`, `resolveWorkflowError` |                                                                                                                                                                            |
| `automation` |                                                                                                                                                                                                        | `leaseDueEvents`, `recordDispatchFailure`, `dispatch` (action, every minute and after each event), `claimEvent`, `recordResult`, `listDueReminders`, `recordWorkflowError` |
| `devTools`   |                                                                                                                                                                                                        | Local deployments only: `seedOverdueLoan`, `seedFailedEvent`, `seedApprovalRace`, `raceState`, `clearDemoData`, `clearE2eData`, `e2eEvents`                                |
| `http`       | `POST /automation/health`, `POST /automation/claim`, `POST /automation/result`, `POST /automation/overdue`, `POST /automation/error` (all HMAC-signed by n8n)                                          |                                                                                                                                                                            |

`lib/` inside `convex/` holds the authorization helpers, date logic, status transitions, idempotency keys and HMAC code, all pure and unit-tested.

## 3b. Repository layout

```
app/page.tsx  app/not-found.tsx  app/sign-in/  app/sign-up/
app/(app)/{dashboard,tools,listings,requests,incoming,loans}/  app/(app)/admin/{listings,lenders,automation,activity}/
components/{ui,layout,providers,tools,requests,loans,admin}/
convex/{schema,users,tools,requests,loans,admin,automation,http,crons,devTools}.ts
convex/{auth.config,convex.config}.ts  convex/lib/
lib/  (client: CSP builder, error messages, date formatting, labels)
n8n/workflows/{request-notification,overdue-reminders,error-handler}.json
scripts/{n8n-setup,hmac-check,race-check,e2e-users}.mts
tests/{unit,integration,e2e}/  proxy.ts  docker-compose.yml  .env.example  .env.n8n.example
```

Workflow names in n8n: `lendloop-request-notification`, `lendloop-overdue-reminders`, `lendloop-error-handler`.

## 4. Authentication and authorization

Clerk issues a session token, and Convex verifies it (`convex/auth.config.ts`). Clerk's Convex integration sets the session token's `aud` to `convex`, so `ConvexProviderWithClerk` sends the session token itself; there is no separate `convex` JWT template. A `users.ensure` mutation provisions the user from the verified identity. It takes no role, ID or email arguments. The first admin is promoted by an internal mutation run from the CLI.

**Required session-token claims.** Clerk's default session token carries no profile data (only `sub`, `sid`, `iss`, `azp`, `aud`, `fva`, `sts`, `v` and timestamps). LendLoop needs exactly three more, added in the Clerk dashboard under _Sessions → Customize session token_:

```json
{
  "name": "{{user.full_name}}",
  "email": "{{user.primary_email_address}}",
  "email_verified": "{{user.email_verified}}"
}
```

Convex maps these standard claims to `identity.name`, `identity.email` and `identity.emailVerified`. They are signed by Clerk, so the browser cannot alter them. Notes:

- Clerk documents `{{user.email_verified}}` as "whether the user has a verified email address", not specifically the primary one, and lists no shortcode for the primary address alone. For a user with one address (the Google sign-in case) the two agree. Users with several addresses could in principle have a verified secondary and an unverified primary; if that matters, Phase 4 can confirm the primary address's status from Clerk's Backend API when provisioning the user.
- Claims refresh with the token (about every 60 seconds), so a profile change can take up to a minute to reach Convex.
- Custom claims share a 1.2 KB cookie budget; three short strings stay well within it. Avatars, phone numbers and organisations are deliberately not added.
- A missing claim is reported as missing (`null`), never as `false`.

**Provisioning.** After Convex accepts the token, the client calls `users.ensure` (no arguments). It inserts the user on first sign-in with `role: "user"` and `isTrusted: false`, writes a `user.created` audit record, and afterwards only syncs `name`, `email` and `emailVerified` from the token. A missing `email_verified` claim is stored as unverified. Uniqueness on `tokenIdentifier` comes from an index lookup inside the mutation, so concurrent first calls cannot create two rows.

**First admin.** Roles change only through the internal `users.setRole`, which clients cannot call. After the person has signed in once:

```bash
npx convex run users:setRole '{"clerkUserId":"user_...","role":"admin"}'
```

The change is audited as `user.role_changed` with no actor and `source: "cli"`.

**Helpers** (`convex/lib/auth.ts`). Every public function starts with one of them; the lint rule `@convex-dev/require-access-control` fails the build otherwise.

| Helper                           | Returns                           | Fails with                                           |
| -------------------------------- | --------------------------------- | ---------------------------------------------------- |
| `requireIdentity`                | verified Clerk identity           | `UNAUTHENTICATED`                                    |
| `requireUser`                    | caller's user row                 | `UNAUTHENTICATED`, `USER_NOT_PROVISIONED`            |
| `requireAdmin`                   | caller, if admin                  | `FORBIDDEN`                                          |
| `requireToolOwner(toolId)`       | caller and tool                   | `NOT_FOUND` if missing or not the owner              |
| `requireLoanParticipant(loanId)` | caller, loan, `lender`/`borrower` | `NOT_FOUND` if missing or not a participant          |
| `requireLoanLender(loanId)`      | caller and loan                   | `FORBIDDEN` for the borrower, `NOT_FOUND` for others |

The rules themselves (`isAdmin`, `ownsTool`, `loanRoleOf`) are pure functions in `convex/lib/permissions.ts`, so no permission logic is written twice. Admins are not owners or participants: admin views go through separate `requireAdmin` functions. Errors are `ConvexError({ code, message })` with user-safe messages (`convex/lib/errors.ts`).

`requests.approve({ requestId })` works like this:

1. Resolve the caller from the verified identity.
2. Load the request, then its tool.
3. Require `tool.ownerId === caller._id`, otherwise return the same "not found" error as for a missing record.
4. Require status `pending`, a tool that is not archived, and no overlapping loan.
5. Insert the loan and mark the request `approved`.
6. Decline every other pending request for the same tool whose dates overlap. Each one gets its own `request.declined` audit record (actor = owner, `reason: "superseded"`, `supersededBy` = the approved request ID) and its own `request.declined` outbox event, exactly as a manual decline would.
7. Write the `request.approved` audit record and outbox event.

Steps 1 to 7 are one mutation. Convex mutations are serializable transactions with optimistic concurrency: if two approvals for overlapping dates run at once, both read the tool's loans, one commits, and the other is retried against the new state, where it fails the overlap check (or finds its own request already auto-declined). Either everything in steps 5 to 7 happens or none of it does.

Public data comes from one query that returns only `{ name, category }`, enforced by a return validator.

## 5. Business rules (interpretations)

- Dates are `YYYY-MM-DD` calendar dates. "Today" comes from one `APP_TIMEZONE` setting (default `Africa/Lagos`).
- `end > start`, both days inclusive. Ranges overlap when `A.start <= B.end && B.start <= A.end`.
- **Overdue is derived, never decided by a job.** One pure function is the source of truth: `isOverdue(loan, today) = loan.returnedAt === undefined && loan.status is active or overdue && today > loan.dueDate`. Every rule that cares (reminder eligibility, the claim recheck, blocking approvals, UI badges) calls it. The stored `overdue` status is a projection written by the hourly cron (`loans.projectOverdue`) so the `by_status_due` index and the admin view can find these loans cheaply; if the cron has not run, behaviour is unchanged. An unreturned overdue loan blocks new requests and approvals for that tool.
- **Duplicate requests:** the same borrower may not hold two _pending_ requests for the same tool with overlapping dates. Non-overlapping pending requests from the same borrower are allowed, and different borrowers may hold overlapping pending requests (the owner chooses; approval declines the rest, see section 4). No broader restriction is imposed, because none is needed to protect an invariant.
- Borrowers may cancel pending requests, or approved ones before the start date. Cancelling an approved request also cancels its loan (`cancelled`), and triggers the notification handling in section 6.
- Only the lender marks a return. Repeating it does nothing.
- Name and category are locked while a request is pending or a loan is outstanding. Condition is locked while a loan is outstanding. Description stays editable; each loan keeps a snapshot.
- Deleting a listing archives it, blocked by pending requests or outstanding loans. Repeating a delete is a no-op (no second audit entry).
- **Listing input** (`convex/lib/toolRules.ts`, shared by server and form): name 2–80 characters on one line, description 10–500 characters; control characters are stripped and whitespace normalised before lengths are checked. Category and condition must be known values. Each owner may have at most 50 live listings.
- **Paused listings** (`isLendingEnabled: false`) disappear from the public list and Browse but stay in My listings.
- **What each audience sees.** Visitors: name and category only (`tools.listPublic`, enforced by its return validator; no IDs). Signed-in members browsing: name, category, condition, description, a "Your listing" flag and a "Trusted lender" badge, but never the owner's name, email or ID. The owner is revealed to a borrower only through an approved loan (Phase 7).
- **Public list size.** The landing page shows the newest 60 listed tools; Browse is paginated (at most 50 per page, enforced on the server).
- **Admin removal** archives the listing (`archivedReason: "admin_removed"`) and declines its pending requests with reason `tool_removed`, each with its own audit entry and notification. It is refused while the tool is on loan (remove it once returned), and repeating it is a no-op. Loan history stays. Removed listings leave the public list, Browse and request pages, but stay visible in admin listing views and name search.
- **Admin functions** (`convex/admin.ts`): list all loans (optionally by status), list and search listings by name (all states), remove a listing, list members with live-listing counts, set trusted-lender status, and read the audit log. Every one calls `requireAdmin` itself; a test enumerates the module's public functions and fails if one is added without a refusal test. Admins see members' emails to identify accounts. Role changes stay CLI-only (`users.setRole`); there is no admin UI for roles.
- **Trusted lenders:** set only by `admin.setTrusted` (audited as `user.trust_changed` with from/to). Members see it as a badge on listings; nothing else about the owner is revealed.
- Creating a request requires a verified email.
- **Request limits** (`convex/lib/requestRules.ts`, shared by server and form): a loan lasts at most 30 days (both days counted) and starts at most 180 days ahead; the optional message is at most 300 characters. A borrower may hold 10 pending requests across all tools and create at most 20 requests per rolling hour.
- **Request checks, in order:** verified email; tool exists, is not archived and lending is enabled (otherwise `NOT_FOUND`, so paused tools stay private); not the caller's own tool (`FORBIDDEN`); valid dates; message; no unreturned overdue loan on the tool; no overlap with an outstanding loan; no overlapping pending request by the same borrower; pending and hourly caps. All run in the creating mutation, so two simultaneous identical requests cannot both succeed.
- **Who can act on a request:** the borrower may cancel it, the tool's owner may approve or decline it (each gets `FORBIDDEN` for the other's actions); anyone else, admins included, gets `NOT_FOUND`. Repeating cancel or decline is a no-op with no extra audit entry or notification; repeating approve returns the existing loan.
- **Approval** rechecks, in the same transaction: the request is still pending, the listing has not been removed (a paused listing may still be approved: pausing stops new requests, not decisions on existing ones), the start date has not passed (the borrower re-requests instead), the tool is not overdue from another loan, and no outstanding loan overlaps. It then creates the loan with a snapshot of the listing, and declines every other overlapping pending request with reason `superseded`.
- **Cancelling an approved request** is the borrower's, and only before the loan's first day; it cancels the loan as well. From the first day the loan can only be ended by the lender marking it returned.
- **Returns:** only the lender marks a loan returned, at any point while it is outstanding (early returns included). A cancelled loan cannot be returned. Returning cancels any reminder not yet sent.
- **Contact details:** once a loan exists, its lender and borrower see each other's email on the loan page so they can arrange the handover. Lists show names only, and nobody outside the loan can load it.
- **Visibility:** the owner sees the borrower's display name, never their email. The borrower does not see the owner's identity until approval. A prospective borrower sees which date ranges are booked, but not by whom.
- **Notifications:** creating, cancelling and declining a request each write one outbox event (`request:<id>:<type>`) in the same transaction. They wait as `pending` until the dispatcher (Phase 9) sends them.

## 6. n8n design

**Outbox.** The state change and its `automationEvents` row commit together. A scheduled dispatcher runs every minute, takes a bounded batch of eligible events and sends them. An immediate scheduled send may speed this up, but delivery does not depend on it.

| Status      | Meaning                                    | Recovery                           |
| ----------- | ------------------------------------------ | ---------------------------------- |
| pending     | Waiting; `nextAttemptAt` controls backoff  | Dispatcher picks it up             |
| dispatching | Convex is delivering to n8n, under a lease | Lease expiry returns it to pending |
| claimed     | n8n holds the lease and is notifying       | Lease expiry returns it to pending |
| completed   | Result recorded                            | Final                              |
| cancelled   | No longer applies (e.g. loan returned)     | Final                              |
| failed      | 5 attempts used, or a permanent error      | Admin retry                        |

- There is no separate "processing" state: a live claim already means that.
- A claim is accepted from `pending` or `dispatching`, because n8n can call back before the dispatcher records its send.
- Each claim issues a new `claimToken`. A result carrying an old token is rejected.

**Callback checks.** `claimEvent` and `recordResult` (behind `/automation/claim` and `/automation/result`) each run as one mutation and check all of the following; any failure rejects the call without writing:

| Check                                                                                     | `claimEvent`                                                 | `recordResult`              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------- |
| Event exists (by event ID / idempotency key)                                              | yes                                                          | yes                         |
| Event type equals the type in the signed body                                             | yes                                                          | yes                         |
| Current status                                                                            | `pending`, `dispatching`, or `claimed` with an expired lease | `claimed`                   |
| Claim token                                                                               | issues a fresh one                                           | must equal the stored token |
| Lease                                                                                     | —                                                            | `leaseUntil > now`          |
| Business recheck (request still in the notified state; loan still unreturned and overdue) | yes, else event becomes `cancelled`                          | —                           |

A worker whose lease expired holds a token that a later claim has replaced, or a lease that is past, so it can never overwrite a newer claim. `completed`, `cancelled` and `failed` are terminal for callbacks; only an admin retry (which resets to `pending` and is audited) leaves `failed`. A rejected late result is logged with its error code so the duplicate send is visible.

**Lease recovery.** The dispatcher cron also scans `by_status_lease` for `dispatching` or `claimed` events whose lease has passed and moves them back to `pending` with the next backoff, counting the attempt. Recovery is the same path as a normal retry.

**Dispatcher idempotency.** Events are created only by the business mutation that causes them, with a deterministic key (`request:<id>:<type>`, `loan:<id>:overdue:<date>`), and the insert is skipped if the key already exists. The dispatcher only changes the status of existing rows, so running it twice (or concurrently) cannot create a logical event; at worst it sends the same event again, which the claim ledger absorbs.

**Cancellation before start.** When an approved request is cancelled before its start date, the same mutation:

1. Moves the `request.approved` event to `cancelled` if it is `pending`, `dispatching` or `claimed`. A claimed worker's result is then rejected, and the mock sink's recheck refuses to record it.
2. Always enqueues a `request.cancelled` event, whether or not the approval was already delivered, so a borrower who saw "approved" also learns it was cancelled.

**Three separate controls:** signature (authentic and unaltered; `crypto.subtle.verify` in Convex, `timingSafeEqual` in n8n), timestamp (5-minute window each way), and the claim ledger (no logical event processed twice). The signature covers `timestamp + "." + rawBody`, with a separate secret per direction.

**Exact bytes.** Signatures are over bytes, not over JSON values, because parsing and re-serialising can change key order, whitespace and number formatting.

- _Convex to n8n:_ the action calls `JSON.stringify` once, signs that string, and sends the same string as the body. Nothing re-serialises it.
- _n8n receiving (confirmed on n8n 2.49.9):_ the Webhook node has **Raw Body** on. The untouched bytes arrive in the binary field `data`; `$json.body` holds a re-serialised copy (observed: a double space and a `\u00e9` escape were lost there but kept in `data`), so it is never used for verification. The Code node reads `data` with `this.helpers.getBinaryDataBuffer(0, "data")`, computes the HMAC over `timestamp + "." + bytes` with Node's `crypto` (allowed via `NODE_FUNCTION_ALLOW_BUILTIN=crypto`; Code nodes run on n8n 2.x task runners), checks the window, compares with `timingSafeEqual`, and only then parses. One Respond node answers 200 or a generic 401.
- _n8n to Convex:_ the Code node builds the JSON string once, signs it, and the HTTP Request node sends that string as a raw body. Convex reads `await request.text()`, verifies, then parses.
- _Tested:_ a unit test signs a body whose key order and spacing differ from `JSON.stringify(JSON.parse(body))` and checks that verifying the re-serialised form fails, proving the raw bytes are what is checked. The live script in Phase 9 sends such a body to the running n8n webhook and expects acceptance, then sends a one-byte change and expects rejection.

**Endpoints and failure handling (Phase 9).** Every Convex HTTP action reads the body as text, rejects anything over 64 KiB (413), verifies, and only then parses (400 on bad JSON). Senders always get a generic `401 {"error":"unauthorized"}`; the specific reason (`missing_headers`, `malformed_timestamp`, `stale_timestamp`, `malformed_signature`, `bad_signature`) is logged by Convex, and the body, signature and secret never are. `POST /automation/health` is a side-effect-free signed connectivity check.

**Replay (known limitation of HMAC alone).** A captured request is only accepted within the 5-minute window, but **within that window a replayed request passes the signature and timestamp checks**: HMAC proves who sent a request and that it is unaltered, not that it is new. HMAC verification therefore does not prevent duplicate processing. As of Phase 9 the only signed endpoint is the side-effect-free health check, so a replay changes nothing. Every state-changing endpoint added in Phase 10 onwards (claim, result, overdue write-back, error report) **must** enforce idempotency in Convex through the claim ledger and deterministic event keys (section 6, "Callback checks"), and is tested against duplicate delivery. A separate nonce store was considered and not added, because it would duplicate the ledger.

**Secrets in n8n (deliberate trade-off, local only).** n8n 2.x blocks `$env` in nodes by default, and Code nodes cannot read n8n credentials. To verify and sign inside workflows, the compose file sets `N8N_BLOCK_ENV_ACCESS_IN_NODE=false`, which lets **any** Code node or expression read the container's environment. Exposure is reduced, not removed:

- only the two HMAC secrets are passed in (`.env.n8n`); `N8N_ENCRYPTION_KEY` is not in the environment (n8n generates it into its data volume);
- the editor and webhooks are bound to `127.0.0.1`, and the only person who can edit workflows is the local operator.

This is acceptable for the isolated local assignment only. For production the preferred design keeps secrets out of workflow code entirely: a small dedicated signing/verification service (or a reverse-proxy/edge function in front of n8n) that holds the secrets, verifies inbound signatures before n8n sees the request and signs outbound calls on n8n's behalf, with `N8N_BLOCK_ENV_ACCESS_IN_NODE` left at its default `true`. Secrets would come from a managed store with rotation applied on both sides, and editor access would be restricted.

**Local runtime.** Any Docker runtime works; this machine uses Colima (`colima start`). n8n's `/healthz` turns OK before migrations and webhook registration finish, so imports should wait for startup to complete and `npm run check:hmac` waits for the webhook to register. Workflow files carry a fixed `id`, so re-importing updates the workflow rather than duplicating it (verified). `n8n import:workflow` unpublishes what it imports, so every import must be followed by `n8n publish:workflow --id=<id>` (for example `LendLoopReqNotif`) and a restart. `npm run n8n:setup` (Phase 15) does all of this: it checks the workflow files are visible in the container (Colima shares only the home directory), waits for `/healthz/readiness` (on a fresh n8n, `/healthz` answers 200 about 15 seconds before migrations finish, and a CLI import started then fails with a conflicting migration), imports the error handler first, publishes each workflow, restarts n8n and waits until the webhook answers.

**Request notifications as built (Phase 10).**

```mermaid
sequenceDiagram
  participant M as Business mutation
  participant O as Outbox (automationEvents)
  participant D as Dispatcher (internal action)
  participant N as n8n workflow
  participant C as Convex HTTP (/claim, /result)
  M->>O: insert event (same transaction), schedule dispatch
  D->>O: lease due events (status dispatching, attempts+1)
  D->>N: signed POST {key, type, sentAt}
  N-->>D: 200 received (or failure: back to pending with backoff)
  N->>C: signed claim {key, type, executionId}
  C->>O: recheck request, new claim token, lease 2 min
  C-->>N: {claimed, claimToken, notification} or {claimed:false, reason}
  N->>C: signed result {claimToken, outcome}
  C->>O: completed + one mockNotifications row (same transaction)
```

- **Data minimisation.** The webhook carries only the event key, type and send time. Recipient name and email, the subject and the text are returned by the claim, built from current data, so a notification never describes a request that has since changed.
- **Delivery and retries.** The dispatcher runs immediately after each event is written and every minute (cron). A non-2xx response, timeout or network error returns the event to `pending` with backoff of 1, 5, 15 and 60 minutes; after 5 attempts it becomes `failed` (about 81 minutes of n8n downtime). Permanent errors (a rejected signature, 4xx other than 404/408/429) go straight to `failed`, since retrying cannot fix them. Expired leases (a dispatch or claim that never finished) count as a failed attempt. `failed` events wait for an admin retry (section 6a); none are retried forever.
- **Counting attempts.** `attempts` rises once per delivery attempt: when the dispatcher leases an event, or when n8n claims it from `pending` or from an expired claim (n8n triggered without a new dispatch, for example by a duplicate webhook). A claim straight after a dispatch is not counted twice. A claim that would exceed 5 attempts marks the event `failed` (`attempt_limit_reached`) instead, so no sequence of claims and failed results can retry indefinitely.
- **State transitions** (the only writes to `status`):

  | From                                        | To                   | When                                                                                             |
  | ------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------ |
  | (new)                                       | `pending`            | business mutation writes the event                                                               |
  | `pending` (due)                             | `dispatching`        | dispatcher leases it (attempts +1, lease 60 s)                                                   |
  | `dispatching`                               | `pending` / `failed` | webhook failed or lease expired (retry policy)                                                   |
  | `pending`, `dispatching`, expired `claimed` | `claimed`            | n8n claims it (new token, lease 2 min; attempts +1 unless from `dispatching`)                    |
  | same                                        | `failed`             | claim would exceed 5 attempts                                                                    |
  | same                                        | `cancelled`          | claim-time recheck finds the request has moved on                                                |
  | `claimed`                                   | `completed`          | result `sent` with the current token inside the lease (mock row written in the same transaction) |
  | `claimed`                                   | `pending` / `failed` | result `failed` (retryable or not) or lease expired                                              |
  | `claimed`                                   | `cancelled`          | result-time recheck finds the request has moved on                                               |
  | `pending`, `dispatching`, `claimed`         | `cancelled`          | an approved loan is cancelled before its start (its approval notice is withdrawn)                |
  | `failed`                                    | `pending`            | admin retry (section 6a, audited)                                                                |

  `completed` and `cancelled` are final.

- **Claim rejections:** `not_found`, `type_mismatch`, `in_progress` (live claim elsewhere), `already_completed`, `cancelled`, `failed`, and `no_longer_applicable` (the request has moved on; the event is cancelled). Result rejections: `not_claimed`, `stale_claim` (token replaced), `lease_expired`, `no_longer_applicable`.
- **n8n side.** One workflow, `lendloop-request-notification`: receive (raw body) → verify signature and payload shape → acknowledge (200/400/401) → sign and claim → deliver only if claimed → sign and report the result. The two HTTP nodes retry 3 times, 2 seconds apart; if they still fail the execution errors and Convex recovers the event when the lease expires.
- **Delivery channel: mock, not real email or Slack.** The assignment allows "a logged mock notification", and that is what is implemented. Nothing is emailed or posted anywhere. The "Deliver notification (mock)" node sends nothing externally; reporting `sent` makes Convex store the subject, text and recipient in `mockNotifications`, one row per event key. That table is the record of what would have been sent. n8n's execution data keeps only non-identifying details for this step. To use a real channel, replace that node with an email or Slack node using n8n credentials, report `failed` with `retryable` set from the provider's answer, and rely on the provider's own idempotency key for the remaining risk of a send that succeeds but whose result is never recorded (see "Limits of the guarantee").
- **Verified live:** round trip on first attempt; duplicate webhook deliveries and replayed claims produce no second notification; with n8n stopped, the business action still commits and its event waits in `pending`, then is delivered after n8n returns. The first deploy of the dispatcher also drained the 10 events queued since Phase 6: 4 were delivered, and 6 whose requests had since moved on (declined, cancelled, or a loan already returned) were cancelled as `no_longer_applicable` instead of sending stale news.

**Overdue reminders as built (Phase 11).** Pulled by n8n, decided by Convex:

1. `lendloop-overdue-reminders` runs daily at 09:07 (Africa/Lagos), or on demand from its "Run now (manual recovery)" trigger, for example after n8n was down at 09:07.
2. It sends a signed `POST /automation/overdue`. Convex picks **today in `APP_TIMEZONE`** itself and returns up to 200 overdue loans, each with the key `loan:<id>:overdue:<today>`. Loans are selected with `isOverdue` on the dates (both `active` past due and stored `overdue`), so a stale stored status neither adds nor hides a loan; loans already reminded today are left out.
3. For each key n8n claims, delivers (mock) only if claimed, and reports the result, through the same ledger as request notifications.

The **ledger lives in Convex, not in n8n's execution history**:

- The first claim of a key creates the reminder event (already `claimed`, attempt 1). Later claims of the same key get `in_progress` or `already_completed`, so reruns, retries, overlapping executions and replays send nothing more.
- A claim (and the result) rechecks that the key's date is today and the loan is still unreturned and overdue; otherwise `no_longer_applicable`. A key for any other date is refused without creating anything.
- Returning a loan cancels its undelivered reminder, so a reminder claimed just before the return is never recorded.
- One reminder per loan per day: the first claim of a new day retires the previous days' undelivered reminder for that loan (`superseded_by_newer_reminder`).
- A retryable send failure returns the event to `pending`; the next run the same day claims it again (counted as an attempt, within the limit of 5). The dispatcher never pushes reminder events.

**Local demo data.** Overdue loans can only exist in the past, so `convex/devTools.ts` provides `seedOverdueLoan` and `clearDemoData` (internal, CLI only) that create and remove a clearly labelled demo lender, borrower (`@example.invalid` emails) and paused listing. Both refuse to run unless `CONVEX_CLOUD_URL` is a local address.

**Verified live (Phase 11):** first run delivered one reminder (attempt 1); a second run the same day found nothing due; three simultaneous signed claims for one reminder gave exactly one `claimed`; replayed claims got `already_completed`; a returned loan was not listed and its claim got `no_longer_applicable`. `clearDemoData` restored the database to its prior counts. n8n's CLI `execute` needs a Manual Trigger and a separate task-broker port (`N8N_RUNNERS_BROKER_PORT`) while the main instance runs.

**Limits of the guarantee.** A return can still happen between a claim and an external send, and a crash between sending and recording can cause a second send. The mock sink is a Convex mutation that rechecks the loan and dedupes by key in one transaction, so neither happens there. A real email provider would need its own idempotency support to narrow the second risk.

## 6a. Failures, inspection and recovery (built and verified in Phase 12)

Two kinds of failure, both visible to admins on **Admin → Automation**:

1. **Outbox events that used up their attempts** (`automationEvents.status = failed`, with `lastErrorCode`). Listed with key, type, attempts and last error. No personal data is shown or stored on the event.
2. **Failed n8n executions.** Both workflows set `settings.errorWorkflow` to `lendloop-error-handler` (id `LendLoopErrors`): Error Trigger → a Code node that builds a short report and signs it with `N8N_INBOUND_SECRET` → `POST /automation/error` (3 tries, 2 s apart). Convex verifies the signature and shape (`parseErrorBody`), then `recordWorkflowError` stores workflow, execution ID, node, mode, retry-of, a machine-readable `errorCode` (`http_400`, `timeout`, `connection_failed`, `node_failed`) and the message after `sanitizeErrorMessage` (emails, bearer/basic credentials, `v1=` signatures, JWTs, `sk_`/`pk_` keys and long hex strings redacted; control characters removed; 300 characters max). One row per execution ID, so n8n retrying the report adds nothing. The full detail stays in n8n's execution log (failed executions are always saved).

**Retry, bounded.** `admin.retryEvent` accepts only a `failed` event, resets it to `pending` with 0 attempts and kicks the dispatcher. Each event can be retried `MAX_MANUAL_RETRIES` = 3 times, so the most delivery attempts any event can ever get is 5 × (1 + 3) = 20. A reminder can be retried only on its own day (any other day's claim is refused anyway; that day's normal run covers the loan). Duplicate sends are still prevented by the claim ledger, not by the retry. Every retry writes `automation.event_retried` (type, previous error, retry number) to the audit log.

**Resolve.** `admin.resolveWorkflowError` marks an error as dealt with (audited `automation.error_resolved`, a no-op when repeated). Resolving retries nothing; it is bookkeeping for the admin.

**No loops.** The error handler has no error workflow of its own, so a failed report is not reported again; it stays in n8n's execution list. Requests that n8n's webhook rejects (bad signature, bad payload) answer 401/400 without failing the execution, so unsigned traffic cannot fill `workflowErrors`. Nothing retries automatically after `failed`.

**If Convex is unreachable** (expected behaviour, not tested live) while n8n is running, the HTTP nodes fail after 3 tries, the error handler's report fails too and is visible only in n8n. The outbox side still recovers on its own: a claimed event whose lease expires returns to `pending` and is retried by the dispatcher, within its attempt limit.

**Local demo data.** `npx convex run devTools:seedFailedEvent` creates a demo overdue loan whose approval notification is already `failed` (as after 81 minutes of n8n downtime), for trying the retry. `clearDemoData` also removes its event and audit entries.

**Verified live (Phase 12):** a signed event that Convex refuses at `/claim` made n8n execution 122 fail at "Claim event" after 3 tries; the error handler reported it and Convex stored one sanitised row (`http_400`, node "Claim event", mode "webhook"). Replaying the same report returned `recorded: false`; a report signed with the wrong secret got 401 and a malformed one 400. From Admin → Automation, retrying a seeded failed `request.approved` event reset it for delivery (it was `completed` within 2 seconds, too fast to observe `pending`; the transition itself is covered by tests). It completed on the first fresh attempt (n8n execution 124) with `manualRetries` 1, exactly one mock notification and one `automation.event_retried` audit entry (retry 1, previous error kept). A second retry of the completed event was refused (`CONFLICT`). Resolving the execution 122 error moved it to Resolved errors with the admin's name. `clearDemoData` then removed the demo users, listing, request, loan, event, notification and audit entry, and nothing else.

**Data sent:** recipient email, tool name, dates, event type.

## 7. Security and testing

- Paginated tool, loan and event queries, each capped at 50 items per page whatever the client asks for.
- Abuse limits on request creation: at most 10 pending requests per borrower and 20 new requests per rolling hour. The webhook endpoints are not rate-limited; they require a valid HMAC signature within a 5-minute window and cap bodies at 64 KiB, and duplicates are absorbed by the claim ledger. The public list is size-bounded; per-visitor limiting would need an edge layer.
- Admin removals, trust changes and event retries are audited. The first-admin bootstrap is documented.
- Argument validators and length limits (description, message), plain-text rendering, security headers, no secrets in code, logs or exported workflows.
- Unit: dates, `isOverdue`, transitions, keys, HMAC (including the raw-bytes test in section 6).
- Integration (convex-test): every ownership and admin boundary, overlaps, repeated operations, plus these specific cases:
  - Two conflicting approvals started together with `Promise.all`: exactly one succeeds, one loan exists, the other request ends `declined`.
  - Approval auto-declines overlapping pending requests and creates one audit record and one outbox event per declined request.
  - A result carrying an old claim token is rejected and does not change the event.
  - An expired lease returns the event to `pending`; the old worker's late result is rejected; a new claim succeeds.
  - Cancelling an approved request before its start cancels an undelivered approval event and enqueues a cancellation event; when the approval was already completed, the cancellation event is still enqueued.
  - Returned loans are excluded from the overdue list and their claim is refused.
  - A reminder is claimed, the loan is returned, then the mock sink refuses to record the reminder.
  - Running the dispatcher twice creates no extra events and sends nothing new once events are claimed.
- _Concurrency caveat:_ convex-test runs mutations in-process and may serialise them, so the `Promise.all` test proves the invariant holds for either ordering, not that real OCC retries work. `npm run check:race` covers that against the real backend (section 7b).
- Live: `npm run check:hmac` sends valid, invalid, expired and replayed requests to the running n8n and Convex.
- E2E (Playwright): the critical flows, using Clerk test users (section 7b).

## 7a. Content Security Policy and accessibility (built and verified in Phase 13)

**CSP.** `proxy.ts` builds a fresh policy per request (`lib/csp.ts`, unit-tested) and sets it on both the request (Next.js and `<ClerkProvider dynamic>` read the nonce from it) and the response. All pages are therefore rendered per request.

| Directive                   | Value                                                                                                                                          | Why                                                                          |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `script-src`                | `'self' 'nonce-…' 'strict-dynamic'` (+ `'unsafe-eval'` in development only, for React's debug stacks)                                          | Only scripts the server rendered can run; they may load what they need       |
| `connect-src`               | `'self'`, the Clerk Frontend API host (decoded from the publishable key), the Convex URL (HTTP and WebSocket), `https://*.protect.clerk.com:*` | Clerk, Convex realtime, and Clerk Protect's probes (which use several ports) |
| `style-src`                 | `'self' 'unsafe-inline'`                                                                                                                       | Clerk injects its component styles at runtime without a nonce                |
| `img-src`                   | `'self' data: https://img.clerk.com`                                                                                                           | Avatars                                                                      |
| `frame-src`                 | `https://challenges.cloudflare.com https://*.protect.clerk.com`                                                                                | Clerk's bot protection on sign-up                                            |
| `worker-src`                | `'self' blob:`                                                                                                                                 | Clerk                                                                        |
| others                      | `default-src 'self'`, `font-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`                |                                                                              |
| `upgrade-insecure-requests` | production with an `https://` Convex URL only                                                                                                  | Would break a local production build against `http://127.0.0.1`              |

Clerk's built-in `contentSecurityPolicy` option was not used: its defaults add Stripe, Google Maps and `http:`/`https:` script sources that this app does not need, and merging can only add sources.

**Verified (Phase 13):** in development (signed in, in the browser pane) and in a production build (`next start`, signed out, headless Chrome) no CSP violations on any page, including Clerk's user menu, sign-in and sign-up. Every script tag on a page carries the nonce except Clerk Protect's, which Clerk's nonced script loads (`'strict-dynamic'`). Injected markup is refused: an inline event handler and a parser-inserted script did not run. The production header has no `'unsafe-eval'`. Not verified: Google sign-in end to end and the Turnstile challenge (neither was triggered).

**Accessibility.** A skip link (first Tab stop) moves focus to `main`, which every page has. Form validation checks every field, links each message with `aria-describedby`, marks fields `aria-invalid`, and moves focus to the first invalid field in page order; server errors are announced with `role="alert"`. Confirmation dialogs (Radix) trap focus, start on the safe option and return focus to their trigger. A custom 404 page replaces Next's default.

**Verified (Phase 13):** axe-core 4.14 (WCAG 2.1 A/AA plus best practices) reports no violations on any signed-in page, the landing page or the 404 page. Fixed along the way: heading levels (list headings were `h3` directly under `h1`), destructive text contrast (now red-700, at least 4.5:1 on its tinted background), and the 404 page's missing `main`. Clerk's own sign-in/sign-up widget has one finding, the "Secured by" text on its orange "Development mode" strip, which appears only with development keys. Keyboard: skip link, tab order, the category select (arrow keys and Enter) and dialogs (Tab stays inside, Escape returns focus) all checked. At 375 px wide no page scrolls horizontally; the navigation strips scroll on their own. Not tested: screen readers themselves (VoiceOver), and dark mode, which the app does not enable.

## 7b. Test suites (Phase 14)

| Suite       | Command                    | Needs                                                     | Covers                                                                                                                                                                  |
| ----------- | -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `npm run test:unit`        | nothing                                                   | Pure rules (dates, requests, tools, permissions, outbox policy, event keys), HMAC, sanitising, CSP builder, route protection, client error messages and date formatting |
| Integration | `npm run test:integration` | nothing (convex-test)                                     | Every Convex function's authorization, business rules, outbox and n8n callbacks, reminders, admin recovery, request limits and page-size caps                           |
| HMAC        | `npm run check:hmac`       | Convex and n8n running                                    | Real signatures against both services                                                                                                                                   |
| Race        | `npm run check:race`       | Convex running                                            | Concurrent approvals on the real backend                                                                                                                                |
| E2E         | `npm run test:e2e`         | Convex, n8n, Next.js (started if not running), test users | The flows below, in Google Chrome                                                                                                                                       |

**Gaps closed in Phase 14** (found by checking each Convex function, limit and client helper against the tests, and the docs against the code):

- Request limits (10 pending, 20 per hour, counted per borrower) and the 50-item page cap on requests, loans and admin lists had no tests.
- `lib/errors.ts`, which keeps internal error text away from users, and `lib/format.ts` (inclusive day counts, month, leap-day and year boundaries, no time-zone shift; the test pins a zone behind UTC so it fails anywhere if the UTC setting is removed) had no tests.
- The docs claimed the webhook endpoints were rate-limited (they are not; corrected above) and that a live double-approval script existed (it did not; added).

Each new test was checked by breaking the guarded code on purpose and confirming the test fails: 6 limit and page-cap mutations, 3 formatting and error-message mutations, and 2 E2E mutations (removing the admin page's role check, removing the CSP response header). All were caught.

**Live concurrency (`npm run check:race`).** Each round seeds a demo tool with two overlapping pending requests (`devTools:seedApprovalRace`), sends both approvals as the demo lender at the same moment over HTTP (two clients, the local admin key acting as that identity, as `npx convex run --identity` does), checks the result with `devTools:raceState`, and clears the demo data. A round passes only if exactly one approval succeeds, the other is refused with `CONFLICT`, exactly one loan exists, and the losing request is `declined`. Results: 14 of 14 rounds passed, and the winner alternated between the two requests, so the approvals really overlapped. Two deliberate breakages confirmed the script is not vacuous:

- Both guards removed (overlap check and auto-decline): every round produced two loans and failed.
- Auto-decline removed, overlap check kept: every round still produced exactly one loan, the second approval refused with `CONFLICT` by the overlap check. This shows Convex's optimistic concurrency control making the second transaction see the first's loan. Those rounds are reported as failures only because the losing request stayed `pending`, which is the expected effect of disabling auto-decline, not a gap in the real code.

So the invariant "a competing overlapping pending request ends `declined`" holds under real concurrent approvals with the code as written; no design change was needed. Both checks run in the same transaction as the approval, so either approval sees the other's writes or is retried.

**E2E (Playwright, `tests/e2e`).**

- Signed out: the landing page shows names and categories only and sends the CSP header; `/dashboard`, `/tools`, `/loans` and `/admin` redirect to sign-in; the skip link is the first Tab stop and moves focus to `main`.
- Lending flow, as two users in separate browser sessions: the lender lists a tool; the borrower finds it, is stopped by the form's validation (focus on the first invalid field), then requests it; the lender approves it from Incoming (it leaves Pending and shows as Approved under All); both see the loan; the borrower keeps the loan page open while the lender marks it returned, and it updates without a reload, then appears under Borrowing history; n8n delivered `request.created` and `request.approved` through the real outbox (each `completed` with a mock notification recorded).
- Authorization in the UI: a member gets "Administrators only." on `/admin/automation` with no Retry buttons; a member opening another user's listing edit URL gets "Listing not found." and no form. The backend refusals themselves are covered by the integration tests.

**E2E setup and cleanup.**

1. `npm run e2e:users` creates two users in the Clerk _development_ instance through the Clerk Backend REST API (refuses a live `sk_live_` key): `lendloop-e2e-lender+clerk_test@example.com` and `lendloop-e2e-borrower+clerk_test@example.com`, with no password. Clerk's test mode never emails `+clerk_test` addresses; sign-in uses the fixed code `424242`, entered by `@clerk/testing`'s `email_code` helper. It writes their emails and display names to `.env.e2e.local`, which is git-ignored. It is idempotent.
2. `npm run test:e2e`. The global setup reads `.env.local` and `.env.e2e.local`, fetches a Clerk testing token (`clerkSetup`, development instances only, so sign-ins are not treated as bots) and clears earlier test data. The tests use the installed Google Chrome (`E2E_BROWSER_CHANNEL=""` switches to Playwright's bundled Chromium after `npx playwright install chromium`).
3. The global teardown runs `devTools:clearE2eData`, which deletes the test users' Convex rows and what is theirs alone: listings, loans and requests where both parties are test users, with their outbox events, mock notifications and audit entries (including the `user.created` entry `users.ensure` writes). It refuses any email that is not a `+clerk_test@example.com` address and only runs on a local deployment. If anything involves a user outside the set (a real member requested a test listing, or an admin acted on one), it deletes nothing and says so; `clearDemoData` applies the same rule to the demo users. Integration tests cover the refusal and that unrelated users' listings, requests, events, notifications and audit entries survive both cleanups.
4. To remove the Clerk accounts as well: `npm run e2e:users -- delete` (also deletes `.env.e2e.local`).

**Verified (Phase 14):** both test users sign in through Clerk's email-code flow; the full suite passes (13 tests); and the local Convex table counts (users, tools, requests, loans, events, audit entries, mock notifications) are identical before and after a run. The first full run showed the cleanup was missing the `user.created` audit entry that `users.ensure` writes for each test account; `clearE2eData` and `clearDemoData` now delete audit entries that target the user, covered by an integration test. Playwright may print "[Clerk Testing] FAPI request failed" when a test closes its browser during one of Clerk's background session refreshes; it does not affect results.

**Not covered:** screen readers, Google sign-in, Cloudflare's sign-up challenge, browsers other than Chrome, and the n8n error workflow from the UI (covered by integration tests and the Phase 12 live check). The E2E suite needs the local stack and is not run in CI.

## 7c. Threat model and security review (Phase 16)

| Threat                                                                   | Mitigation                                                                                                                                                                                                                                                                                                                                                                                                                                         | Evidence                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A member reads or changes someone else's data by calling Convex directly | 32 of the 33 public queries and mutations authorize the caller themselves (`requireUser`, `requireAdmin`, `requireToolOwner`, `requireLoanParticipant`, `requireLoanLender`, `requireRequestParticipant`, `requireIdentity`); the 33rd, `tools.listPublic`, is intentionally unauthenticated and returns only the name and category of live listings, capped in size. Owner and borrower IDs are derived on the server, never taken from arguments | Per-function boundary tests (integration suite); a test enumerates `convex/admin.ts` and fails if a function lacks a refusal test; ESLint `@convex-dev/require-access-control` as an error; Phase 16 review of each public function |
| Forged identity or role                                                  | Identity comes only from the Clerk JWT verified by Convex (`CLERK_JWT_ISSUER_DOMAIN`, audience `convex`); `users.ensure` takes no arguments; roles change only through the internal `users.setRole` (CLI)                                                                                                                                                                                                                                          | `users` and `authorization` integration tests                                                                                                                                                                                       |
| Unauthenticated access to app pages                                      | `await auth.protect()` on every page under `app/(app)`                                                                                                                                                                                                                                                                                                                                                                                             | `tests/unit/route-protection.test.ts`; E2E redirects                                                                                                                                                                                |
| Forged or tampered n8n traffic                                           | HMAC-SHA256 over timestamp and raw body, separate secrets per direction, constant-time verification, 64 KiB body cap, 5-minute window; all five HTTP routes verify before parsing                                                                                                                                                                                                                                                                  | HMAC unit tests, `http-auth` integration tests, `npm run check:hmac` against the live services                                                                                                                                      |
| Replayed or duplicated webhooks, concurrent n8n runs                     | Claim ledger in Convex (idempotency key, claim token, leases); terminal states reject late results                                                                                                                                                                                                                                                                                                                                                 | Automation and reminder integration tests; replay cases in `check:hmac`; Phase 11 concurrent-claim check                                                                                                                            |
| Double booking under concurrency                                         | Approval checks overlaps and declines competing requests in one transaction; Convex OCC serialises conflicting approvals                                                                                                                                                                                                                                                                                                                           | Integration tests; `npm run check:race` on the real backend (section 7b)                                                                                                                                                            |
| Unbounded retries or reads                                               | 5 automatic attempts with backoff, 3 audited manual retries; 50-item page cap; request creation limits                                                                                                                                                                                                                                                                                                                                             | Integration tests and mutation checks (sections 6a, 7b)                                                                                                                                                                             |
| Script injection (XSS)                                                   | React text rendering only (no `dangerouslySetInnerHTML`, `innerHTML` or `eval`); nonce-based CSP with `strict-dynamic`                                                                                                                                                                                                                                                                                                                             | Phase 13 live CSP checks, including injected handlers and scripts being refused                                                                                                                                                     |
| Clickjacking, sniffing, referrer leaks                                   | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, restrictive `Permissions-Policy`, HSTS in production                                                                                                                                                                                                                                                                                                         | `next.config.ts`, `lib/csp.ts`, CSP unit tests                                                                                                                                                                                      |
| Secrets or personal data leaking                                         | Secrets only in git-ignored env files and the Convex deployment; error messages to users are generic unless an application error; workflow error messages are scrubbed before storage; logs carry event keys and error codes only                                                                                                                                                                                                                  | Phase 16 scans (below); `sanitize` unit tests; `lib/errors.ts` tests                                                                                                                                                                |
| Test or demo tooling damaging real data                                  | `devTools` functions refuse non-local deployments; cleanup refuses to delete anything shared with users outside the demo/test set                                                                                                                                                                                                                                                                                                                  | `reminders.test.ts` devTools cases and mutation checks (section 7b)                                                                                                                                                                 |

**Phase 16 review results** (on the branch as committed):

- Every blob in the repository's history (288 file versions) was scanned for Clerk keys, JWTs, 64-character hex secrets, private keys, Clerk user, session and instance identifiers, and personal email addresses. Only the two fake keys used as redaction test fixtures matched. No `.env` file other than the two templates, no Convex local state, database, build output or test report has ever been committed. None of the 66 document IDs in the local development database appears in any tracked file.
- Each of the 33 public Convex functions was checked by hand: 32 enforce caller authorization, and `tools.listPublic` is intentionally unauthenticated, exposing only a bounded list of listing names and categories. All 5 HTTP routes verify the HMAC signature before reading the body. Every Convex function declares argument and return validators.
- `npm audit`: no known vulnerabilities reported in any dependency (as of the review date). Exported n8n workflows contain no credentials or pinned data.
- Commits are authored with the repository owner's Git identity; no other personal data is in the repository.

**What this review does and does not establish.** It is a repository audit: automated scans plus a manual reading of the authorization, signature, logging and rendering code, backed by the test suites. That is strong evidence against the classes of problem it looked for, not proof that no vulnerability remains. It was not an external penetration test, and it does not cover the hosted services (Clerk, Convex, n8n) or future dependency advisories.

**Residual risks** (documented, not fixed): the 5-minute replay window is absorbed by the ledger rather than prevented; n8n reads the HMAC secrets from its environment locally (production should use a signing service, see the README); no per-IP rate limiting at the edge; Clerk development instances are not for production use; accessibility not tested with screen readers.

## 8. Phases and verification gates

| Phase                     | You verify before we continue                             |
| ------------------------- | --------------------------------------------------------- |
| 1 Architecture            | Rules in section 5                                        |
| 2 Setup                   | Install, typecheck, lint and build pass                   |
| 3 Schema and Clerk        | Sign in works; Convex sees the identity                   |
| 4 Authorization helpers   | User row created; helper tests pass                       |
| 5 Tools and public list   | Two accounts; no private fields on the public page        |
| 6 Requests                | Own-tool and bad-date requests rejected                   |
| 7 Loans                   | Overlap, concurrent-approval and double-return tests pass |
| 8 Admin                   | Normal user is refused by the backend                     |
| 9 HMAC                    | Bad and expired signatures rejected live                  |
| 10 Notifications          | Event makes the round trip; survives n8n being stopped    |
| 11 Reminders              | Running twice gives one reminder; returned loans get none |
| 12 Error handling         | A forced failure is visible and retryable                 |
| 13 UI and accessibility   | Keyboard and mobile pass                                  |
| 14 Tests                  | Full suite output                                         |
| 15 Docs and Docker        | Clean clone runs from the README                          |
| 16 Security review and PR | Secret scan, diff review, PR opened                       |
