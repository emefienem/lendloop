import { expect, test } from "@playwright/test";

// Signed out: what a visitor can and cannot see.

test("the landing page lists tools by name and category only", async ({
  page,
}) => {
  const response = await page.goto("/");
  expect(response?.headers()["content-security-policy"]).toMatch(
    /script-src 'self' 'nonce-[^']+' 'strict-dynamic'/,
  );
  await expect(
    page.getByRole("heading", { name: /Borrow what you need/ }),
  ).toBeVisible();
  // No owner names, emails, descriptions or request controls for visitors.
  await expect(page.getByText(/@/)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: /Request to borrow/ }),
  ).toHaveCount(0);
});

for (const path of ["/dashboard", "/tools", "/loans", "/admin"]) {
  test(`${path} sends visitors to sign in`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(page.getByLabel("Email address")).toBeVisible();
  });
}

test("the skip link is the first tab stop and focuses main", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
});
