import { expect, test, type Browser, type Page } from "@playwright/test";
import { dayFromToday, e2eUser, eventsFor, loadEnv, signIn } from "./support";

// The core loop, as two real users in separate browser sessions: list a
// tool, request it, approve, see the loan on both sides, return it. Also
// checks n8n delivered the request notifications through the real outbox.

loadEnv();
test.describe.configure({ mode: "serial" });

const toolName = `E2E hedge trimmer ${Date.now().toString(36)}`;
let lender: Page;
let borrower: Page;

async function sessionFor(browser: Browser, role: "lender" | "borrower") {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, role);
  return page;
}

test.beforeAll(async ({ browser }) => {
  lender = await sessionFor(browser, "lender");
  borrower = await sessionFor(browser, "borrower");
});
test.afterAll(async () => {
  await lender?.context().close();
  await borrower?.context().close();
});

test("the lender lists a tool", async () => {
  await lender.goto("/listings/new");
  await lender.getByLabel("Name").fill(toolName);
  await lender.getByRole("combobox", { name: "Category" }).click();
  await lender.getByRole("option", { name: "Garden" }).click();
  await lender.getByRole("combobox", { name: "Condition" }).click();
  await lender.getByRole("option", { name: "Good" }).click();
  await lender
    .getByLabel("Short description")
    .fill("Cordless, with a spare battery. Please clean after use.");
  await lender.getByRole("button", { name: "Publish listing" }).click();
  await expect(lender).toHaveURL(/\/listings$/);
  await expect(lender.getByRole("heading", { name: toolName })).toBeVisible();
});

test("the borrower finds it and requests it, and form errors are shown", async () => {
  await borrower.goto("/tools");
  await borrower
    .getByRole("link", { name: `Request to borrow ${toolName}` })
    .click();
  await expect(
    borrower.getByRole("heading", { name: "Request to borrow" }),
  ).toBeVisible();

  // Submitting without dates is refused client-side, with focus on the field.
  await borrower.getByRole("button", { name: "Send request" }).click();
  await expect(borrower.getByLabel("First day")).toBeFocused();
  await expect(borrower.getByLabel("First day")).toHaveAttribute(
    "aria-invalid",
    "true",
  );

  await borrower.getByLabel("First day").fill(dayFromToday(0));
  await borrower.getByLabel("Last day").fill(dayFromToday(2));
  await borrower
    .getByLabel("Message to the owner (optional)")
    .fill("Need it for the weekend, thanks!");
  await borrower.getByRole("button", { name: "Send request" }).click();
  await expect(borrower).toHaveURL(/\/requests$/);
  await expect(borrower.getByRole("heading", { name: toolName })).toBeVisible();
  await expect(
    borrower.getByRole("listitem").filter({ hasText: toolName }),
  ).toContainText("Pending");
});

test("the lender approves it from Incoming", async () => {
  const { name } = e2eUser("borrower");
  await lender.goto("/incoming");
  await lender
    .getByRole("button", { name: `Approve ${name}'s request for ${toolName}` })
    .click();
  const dialog = lender.getByRole("alertdialog", {
    name: "Approve this request?",
  });
  await dialog.getByRole("button", { name: "Approve request" }).click();
  await expect(
    lender.getByText("Request approved. The loan is set up."),
  ).toBeVisible();
  // It leaves the Pending view and shows as Approved under All.
  await expect(
    lender.getByRole("listitem").filter({ hasText: toolName }),
  ).toHaveCount(0);
  await lender
    .getByRole("navigation", { name: "Request filter" })
    .getByRole("link", { name: "All" })
    .click();
  await expect(
    lender.getByRole("listitem").filter({ hasText: toolName }),
  ).toContainText("Approved");
});

test("both sides see the loan, and the lender marks it returned", async () => {
  // The borrower keeps the loan page open while the lender returns it.
  await borrower.goto("/loans");
  await borrower.getByRole("link", { name: toolName }).click();
  await expect(borrower).toHaveURL(/\/loans\/.+/);
  await expect(borrower.getByText("Returned")).toHaveCount(0);

  await lender.goto("/loans");
  await lender.getByRole("link", { name: toolName }).click();
  await lender.getByRole("button", { name: /Mark returned/ }).click();
  await lender
    .getByRole("alertdialog", { name: "Mark this tool as returned?" })
    .getByRole("button", { name: "Mark returned" })
    .click();
  await expect(lender.getByText("Loan marked returned.")).toBeVisible();

  // Reactive: the borrower's open page updates without a reload.
  await expect(borrower.getByText("Returned").first()).toBeVisible();
  // And the loan has moved from Active to the borrower's history.
  await borrower.goto("/loans");
  await expect(borrower.getByRole("link", { name: toolName })).toHaveCount(0);
  await borrower.goto("/loans?view=borrowed");
  await expect(borrower.getByRole("link", { name: toolName })).toBeVisible();
});

test("n8n delivered the request notifications through the outbox", async () => {
  // request.created and request.approved, each claimed, sent and recorded
  // once by the real n8n workflow.
  await expect
    .poll(
      async () =>
        (await eventsFor(toolName))
          .map((e) => `${e.type}:${e.status}:${e.sent}`)
          .sort(),
      {
        timeout: 60_000,
        intervals: [2_000],
      },
    )
    .toEqual([
      "request.approved:completed:true",
      "request.created:completed:true",
    ]);
});
