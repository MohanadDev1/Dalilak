import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Provider dashboard — access control", () => {
  for (const route of [
    "/provider/dashboard",
    "/provider/requests",
    "/provider/portfolio",
    "/provider/services",
    "/provider/services/new",
    "/workspace",
    "/workspace/profile",
  ]) {
    test(`guest cannot open /en${route}`, async ({ page }) => {
      await page.goto(`/en${route}`);
      await expectRedirectedToLogin(page, "en");
    });
  }
});

test.describe("Provider dashboard — signed-in provider", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("provider");
    await loginAs(page, "provider");
  });

  test("dashboard renders without errors and without horizontal overflow", async ({
    page,
  }) => {
    await page.goto("/en/provider/dashboard");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
  });

  test("incoming requests page loads", async ({ page }) => {
    await page.goto("/en/provider/requests");
    await expect(page.getByText("Incoming Service Requests").first()).toBeVisible();
  });

  test("portfolio management page loads", async ({ page }) => {
    await page.goto("/en/provider/portfolio");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });

  test("service management page loads and offers adding a service", async ({
    page,
  }) => {
    await page.goto("/en/provider/services");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.locator("a[href$='/provider/services/new']").first()).toBeVisible();
  });

  test("provider profile management page loads", async ({ page }) => {
    await page.goto("/en/workspace/profile");
    await expect(page.locator("h1").first()).toBeVisible();
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
  });

  test("provider dashboard works on a Arabic RTL locale", async ({ page }) => {
    await page.goto("/ar/provider/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("h1").first()).toBeVisible();
  });
});
