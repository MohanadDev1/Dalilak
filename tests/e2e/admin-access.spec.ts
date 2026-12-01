import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

const ADMIN_ROUTES = [
  "/admin",
  "/admin/dashboard",
  "/admin/users",
  "/admin/roles",
  "/admin/categories",
  "/admin/locations",
  "/admin/providers",
  "/admin/services",
  "/admin/requests",
  "/admin/payments",
  "/admin/reviews",
  "/admin/announcements",
  "/admin/audit-logs",
  "/admin/settings",
];

test.describe("Admin access — guests", () => {
  for (const route of ADMIN_ROUTES) {
    test(`guest is redirected to login from /en${route}`, async ({ page }) => {
      await page.goto(`/en${route}`);
      await expectRedirectedToLogin(page, "en");
    });
  }

  test("Arabic admin route also redirects guests to the Arabic login", async ({
    page,
  }) => {
    await page.goto("/ar/admin/users");
    await expectRedirectedToLogin(page, "ar");
  });

  test("guest redirect preserves the intended admin destination in `next`", async ({
    page,
  }) => {
    await page.goto("/en/admin/categories");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)categories/);
  });
});

test.describe("Admin access — non-admin customer", () => {
  for (const route of ADMIN_ROUTES) {
    test(`customer is denied /en${route}`, async ({ page }) => {
      requireCredentials("customer");
      await loginAs(page, "customer");

      await page.goto(`/en${route}`);
      await expect(page).not.toHaveURL(/\/admin/);
      await expect(page).toHaveURL(/error=admin_access_denied/);
    });
  }

  test("customer cannot reach the admin user-detail route", async ({ page }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/users/00000000-0000-0000-0000-000000000000");
    await expect(page).not.toHaveURL(/\/admin/);
  });
});

test.describe("Admin access — administrator", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("admin dashboard loads", async ({ page }) => {
    await page.goto("/en/admin/dashboard");
    await expect(page).toHaveURL(/\/en\/admin\/dashboard/);
    await expect(page.getByText("Dashboard Overview").first()).toBeVisible();
  });

  test("user management loads", async ({ page }) => {
    await page.goto("/en/admin/users");
    await expect(page.getByText("User & Provider Accounts").first()).toBeVisible();
  });

  test("category management loads", async ({ page }) => {
    await page.goto("/en/admin/categories");
    await expect(page.getByText("Categories & Subcategories").first()).toBeVisible();
  });

  test("platform settings loads", async ({ page }) => {
    await page.goto("/en/admin/settings");
    await expect(
      page.getByText("Platform Settings & Operational Policies").first(),
    ).toBeVisible();
  });
});
