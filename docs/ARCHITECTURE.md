# LendLoop: Architecture and Implementation Plan

Status: Phase 1, revised after review. No application code exists yet.

## 1. System

```mermaid
flowchart LR
  B[Browser] --> N[Next.js App Router]
  B <--> C[Convex]
  B --> K[Clerk]
  K -- signed JWT --> C
  C -- "HMAC webhook (internal action)" --> W[n8n in Docker]
  W -- "HMAC claim / result / overdue" --> H[Convex HTTP actions]
  H --> C
  W --> S[Mock notification sink or Discord]
```

Outbound webhooks are sent by a Convex **internal action**. Convex HTTP actions only receive requests, so they handle the n8n-to-Convex direction.

**Local setup:** a local Convex deployment (API on 3210, HTTP actions on 3211) with n8n in Docker on 5678. Convex calls `localhost:5678`; n8n calls `host.docker.internal:3211`. No tunnel should be needed (tested in Phase 9). Docker Desktop (macOS, Windows) provides `host.docker.internal`; on Linux, Compose adds `extra_hosts: host.docker.internal:host-gateway`. If the local backend listens only on loopback, Linux will need host networking instead. A cloud Convex deployment could not reach n8n on a laptop without one.

## 2. Versions (npm, 28 Dec 2026)

| Package | Use | Note |
|---|---|---|
| Node | 22.12+ | |
| next / react | 16.5 / 19.3 | Route protection lives in `proxy.ts` |
| convex | 1.52 | |
| @clerk/nextjs | 7.15 | |
| tailwindcss | 4.3 | With shadcn/ui (Radix) for accessible components |
| typescript | **6.0.x** | Latest is 7.1; typescript-eslint supports only below 6.1 |
| eslint | 9.x or 10.x | `eslint-config-next` 16.5 accepts `>=9`; pick at install, after a lint run |
| vitest, convex-test, Playwright | tests | |
| n8n | pinned image tag | Chosen and tested in Phase 9 |
| Docker Compose | 5.1 (standalone) | This machine has `docker-compose`, not the `docker compose` plugin; the README shows both |

## 3. Schema

| Table | Key fields | Indexes |
|---|---|---|
| users | tokenIdentifier, email, name, role, isTrusted | by_token |
| tools | ownerId, name, category, condition, description, isLendingEnabled, archivedAt | by_owner, by_listed_category |
| borrowRequests | toolId, ownerId, borrowerId, startDate, endDate, message, status, decidedAt | by_borrower, by_owner_status, by_tool_status |
| loans | toolId, lenderId, borrowerId, requestId, toolSnapshot, startDate, dueDate, returnedAt, status | by_tool_status, by_status_due, by_lender, by_borrower |
| automationEvents | key, type, requestId, loanId, status, attempts, createdAt, updatedAt, nextAttemptAt, leaseUntil, claimToken, executionId, completedAt, lastErrorCode | by_key, by_status_next, by_status_lease |
| auditLogs | actorId, action, targetType, targetId, metadata | by_target |

`ownerId` on a request is copied from the tool by the server, never accepted from the client.

**Availability** is calculated, not stored: not archived, lending enabled, and no outstanding loan covering the dates. `isLendingEnabled` is the owner's switch.

**Loan status:** `active` means an approved loan that is not yet closed, not that the borrower already holds the tool. The spec also requires `overdue`, so a daily job sets it, but no rule depends on that job having run. "Upcoming", "Ongoing" and "Overdue" are derived from the dates. `active` and `overdue` both count as outstanding.

## 3a. Convex functions and HTTP endpoints

Every public function takes validated IDs only; caller identity, owner and borrower IDs are derived on the server.

| Module | Public (authenticated unless noted) | Internal |
|---|---|---|
| `users` | `ensure`, `me` | `promoteToAdmin` (CLI only) |
| `tools` | `listPublic` (unauthenticated, `{name, category}` only), `browse`, `get`, `mine`, `create`, `update`, `setLending`, `archive` | |
| `requests` | `create`, `cancel`, `approve`, `decline`, `mine`, `incoming`, `get` | |
| `loans` | `mine`, `get`, `markReturned` | `markOverdue` (daily cron) |
| `admin` | `listLoans`, `searchTools`, `removeTool`, `setTrusted`, `listEvents`, `retryEvent` | |
| `automation` | | `enqueue`, `dispatch` (action, cron), `claim`, `recordResult`, `listOverdueForReminder`, `recordWorkflowError` |
| `http` | `POST /automation/claim`, `POST /automation/result`, `POST /automation/overdue`, `POST /automation/error` (all HMAC-signed by n8n) | |

`lib/` inside `convex/` holds the authorization helpers, date logic, status transitions, idempotency keys and HMAC code, all pure and unit-tested.

## 3b. Repository layout

```
app/(public)  app/(app)/{dashboard,tools,listings,requests,incoming,loans,account}  app/(app)/admin
components/{ui,layout,tools,requests,loans,admin}
convex/{schema,users,tools,requests,loans,admin,automation,http,crons}.ts  convex/lib/
lib/  (client-side formatting and shared types only)
n8n/workflows/{request-notification,overdue-reminders,error-handler}.json
tests/{unit,integration,e2e}  scripts/  docker-compose.yml  .env.example
```

Workflow names in n8n: `lendloop-request-notification`, `lendloop-overdue-reminders`, `lendloop-error-handler`.

## 4. Authentication and authorization

Clerk issues a JWT, and Convex verifies it (`convex/auth.config.ts`). A `users.ensure` mutation provisions the user from the verified identity. It takes no role, ID or email arguments. The first admin is promoted by an internal mutation run from the CLI.

Every function goes through `requireUser`, `requireAdmin`, `requireToolOwner` or `requireLoanParticipant`.

`requests.approve({ requestId })` works like this:

1. Resolve the caller from the verified identity.
2. Load the request, then its tool.
3. Require `tool.ownerId === caller._id`, otherwise return the same "not found" error as for a missing record.
4. Require status `pending`, a tool that is not archived, and no overlapping loan.
5. Insert the loan, update the request, decline other overlapping pending requests, and write the audit log and outbox events.

All of step 1 to 5 is one mutation. Convex mutations are serializable transactions, so two concurrent approvals cannot both pass the overlap check.

Public data comes from one query that returns only `{ name, category }`, enforced by a return validator.

## 5. Business rules (interpretations)

- Dates are `YYYY-MM-DD` calendar dates. "Today" comes from one `APP_TIMEZONE` setting (default `Africa/Lagos`).
- `end > start`, both days inclusive. Ranges overlap when `A.start <= B.end && B.start <= A.end`.
- A loan is overdue from the day after its due date. An unreturned overdue loan blocks new requests and approvals.
- Different borrowers may hold overlapping *pending* requests. One borrower may not.
- Borrowers may cancel pending requests, or approved ones before the start date (which cancels the loan).
- Only the lender marks a return. Repeating it does nothing.
- Name and category are locked while a request is pending or a loan is outstanding. Condition is locked while a loan is outstanding. Description stays editable; each loan keeps a snapshot.
- Deleting a listing archives it, blocked by pending requests or outstanding loans.
- Admin removal archives the listing and declines pending requests. Loan history stays.
- Creating a request requires a verified email.

## 6. n8n design

**Outbox.** The state change and its `automationEvents` row commit together. A scheduled dispatcher runs every minute, takes a bounded batch of eligible events and sends them. An immediate scheduled send may speed this up, but delivery does not depend on it.

| Status | Meaning | Recovery |
|---|---|---|
| pending | Waiting; `nextAttemptAt` controls backoff | Dispatcher picks it up |
| dispatching | Convex is delivering to n8n, under a lease | Lease expiry returns it to pending |
| claimed | n8n holds the lease and is notifying | Lease expiry returns it to pending |
| completed | Result recorded | Final |
| cancelled | No longer applies (e.g. loan returned) | Final |
| failed | 5 attempts used, or a permanent error | Admin retry |

- There is no separate "processing" state: a live claim already means that.
- A claim is accepted from `pending` or `dispatching`, because n8n can call back before the dispatcher records its send.
- Each claim issues a new `claimToken`. A result carrying an old token is rejected.

**Three separate controls:** signature (authentic and unaltered; `crypto.subtle.verify` in Convex, `timingSafeEqual` in n8n), timestamp (5-minute window each way), and the claim ledger (no logical event processed twice). The signature covers `timestamp.rawBody`, with a separate secret per direction. Phase 9 tests that n8n verifies the exact bytes Convex signed.

**Reminders.** n8n fetches overdue loans daily, then claims each with key `loanId:overdue:date`. The claim mutation rechecks that the loan is unreturned and past due. Events pulled this way are not pushed by the dispatcher.

**Limits of the guarantee.** A return can still happen between a claim and an external send, and a crash between sending and recording can cause a second send. The mock sink is a Convex mutation that rechecks the loan and dedupes by key in one transaction, so neither happens there. A real email provider would need its own idempotency support to narrow the second risk.

**Errors.** The error workflow records workflow name, execution ID and an error code. Permanent validation and authorization errors are not retried.

**Data sent:** recipient email, tool name, dates, event type.

## 7. Security and testing

- Paginated tool, loan and event queries.
- Rate limits on request creation and the webhook endpoints. The public list is size-bounded; per-visitor limiting would need an edge layer.
- Admin removals, trust changes and event retries are audited. The first-admin bootstrap is documented.
- Argument validators and length limits (description, message), plain-text rendering, security headers, no secrets in code, logs or exported workflows.
- Unit: dates, transitions, keys, HMAC.
- Integration (convex-test): every ownership and admin boundary, overlaps, repeated operations.
- Live: a script that sends valid, invalid, expired and replayed requests to the running n8n and Convex.
- E2E (Playwright): the critical flows, using Clerk test users.

## 8. Phases and verification gates

| Phase | You verify before we continue |
|---|---|
| 1 Architecture | Rules in section 5 |
| 2 Setup | Install, typecheck, lint and build pass |
| 3 Schema and Clerk | Sign in works; Convex sees the identity |
| 4 Authorization helpers | User row created; helper tests pass |
| 5 Tools and public list | Two accounts; no private fields on the public page |
| 6 Requests | Own-tool and bad-date requests rejected |
| 7 Loans | Overlap and double-return tests pass |
| 8 Admin | Normal user is refused by the backend |
| 9 HMAC | Bad and expired signatures rejected live |
| 10 Notifications | Event makes the round trip; survives n8n being stopped |
| 11 Reminders | Running twice gives one reminder; returned loans get none |
| 12 Error handling | A forced failure is visible and retryable |
| 13 UI and accessibility | Keyboard and mobile pass |
| 14 Tests | Full suite output |
| 15 Docs and Docker | Clean clone runs from the README |
| 16 Security review and PR | Secret scan, diff review, PR opened |
