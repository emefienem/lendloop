import { expect, test } from "@playwright/test";
import { loadEnv, signIn } from "./support";

// The UI reflects backend refusals; the backend checks are covered by the
// integration tests, these confirm a signed-in user can't get around them
// by typing URLs.

loadEnv();

test("a member cannot use the admin area", async ({ page }) => {
  await signIn(page, "borrower");
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin/automation");
  await expect(page.getByText("Administrators only.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Retry/ })).toHaveCount(0);
});

test("a member cannot open someone else's listing for editing", async ({
  browser,
}) => {
  const lender = await (await browser.newContext()).newPage();
  await signIn(lender, "lender");
  await lender.goto("/listings/new");
  const name = `E2E ladder ${Date.now().toString(36)}`;
  await lender.getByLabel("Name").fill(name);
  await lender.getByRole("combobox", { name: "Category" }).click();
  await lender.getByRole("option", { name: "Other" }).click();
  await lender.getByRole("combobox", { name: "Condition" }).click();
  await lender.getByRole("option", { name: "Fair" }).click();
  await lender.getByLabel("Short description").fill("Three-metre ladder.");
  await lender.getByRole("button", { name: "Publish listing" }).click();
  await expect(lender).toHaveURL(/\/listings$/);
  await lender
    .getByRole("listitem")
    .filter({ hasText: name })
    .getByRole("link", { name: /Edit/ })
    .click();
  await expect(lender).toHaveURL(/\/listings\/.+\/edit$/);
  const editUrl = lender.url();

  const borrower = await (await browser.newContext()).newPage();
  await signIn(borrower, "borrower");
  await borrower.goto(editUrl);
  await expect(borrower.getByText("Listing not found.")).toBeVisible();
  await expect(borrower.getByLabel("Name")).toHaveCount(0);

  await lender.context().close();
  await borrower.context().close();
});
