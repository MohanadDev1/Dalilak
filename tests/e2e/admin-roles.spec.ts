import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Admin Roles & Users Upgrade — access control", () => {
  test("guest is redirected to English login from /en/admin/roles", async ({
    page,
  }) => {
    await page.goto("/en/admin/roles");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)roles/);
  });

  test("guest is redirected to Arabic login from /ar/admin/roles", async ({
    page,
  }) => {
    await page.goto("/ar/admin/roles");
    await expectRedirectedToLogin(page, "ar");
  });

  test("guest is redirected to login from /en/admin/users with filters", async ({
    page,
  }) => {
    await page.goto("/en/admin/users?accountType=providers&sort=name_asc");
    await expectRedirectedToLogin(page, "en");
  });

  test("non-admin customer is denied /en/admin/roles", async ({ page }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/roles");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);
  });
});

test.describe("Admin Roles & Users Upgrade — super_admin workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads English /en/admin/roles console with anti-escalation banner and promote dialog", async ({
    page,
  }) => {
    await page.goto("/en/admin/roles");
    await expect(
      page.getByRole("heading", { name: /Admin Team, Roles & Permissions/i }),
    ).toBeVisible();
    await expect(
      page.getByText(/Anti-Escalation Governance Active/i),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Promote Existing User/i }),
    ).toBeVisible();
  });

  test("loads Arabic RTL /ar/admin/roles and upgraded /ar/admin/users with CSV export", async ({
    page,
  }) => {
    await page.goto("/ar/admin/roles");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("heading", { name: /إدارة فريق المشرفين والأدوار/ }),
    ).toBeVisible();

    await page.goto("/ar/admin/users");
    await expect(
      page.getByRole("button", { name: /تصدير CSV/ }),
    ).toBeVisible();
  });
});
