import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Customer dashboard — access control", () => {
  for (const route of [
    "/customer/dashboard",
    "/customer/requests",
    "/account",
    "/profile",
    "/profile/edit",
  ]) {
    test(`guest cannot open /en${route}`, async ({ page }) => {
      await page.goto(`/en${route}`);
      await expectRedirectedToLogin(page, "en");
    });
  }
});

test.describe("Customer dashboard — signed-in customer", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");
  });

  test("dashboard renders without errors and without horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/en/customer/dashboard");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("requests page loads", async ({ page }) => {
    await page.goto("/en/customer/requests");
    await expect(page.getByText("My Service Requests").first()).toBeVisible();
  });

  test("profile page loads and edit form has labelled inputs", async ({ page }) => {
    await page.goto("/en/profile/edit");
    const inputs = page.locator("form input:not([type='hidden']):not([type='file'])");
    const count = await inputs.count();
    expect(count).toBeGreaterThan(0);

    for (let index = 0; index < count; index += 1) {
      const input = inputs.nth(index);
      const id = await input.getAttribute("id");
      const ariaLabel = await input.getAttribute("aria-label");
      const labelled = id
        ? (await page.locator(`label[for="${id}"]`).count()) > 0
        : false;
      expect(
        labelled || Boolean(ariaLabel),
        `profile input ${id ?? index} must be labelled`,
      ).toBe(true);
    }
  });

  test("customer dashboard works in Arabic RTL", async ({ page }) => {
    await page.goto("/ar/customer/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("h1").first()).toBeVisible();
  });
});
