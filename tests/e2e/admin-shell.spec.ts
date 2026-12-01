import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Admin Shell — access control on valid and unknown routes", () => {
  test("guest is redirected to English login from unknown /en/admin/* route", async ({
    page,
  }) => {
    await page.goto("/en/admin/non-existent-module");
    await expectRedirectedToLogin(page, "en");
  });

  test("guest is redirected to Arabic login from unknown /ar/admin/* route", async ({
    page,
  }) => {
    await page.goto("/ar/admin/non-existent-module");
    await expectRedirectedToLogin(page, "ar");
  });
});

test.describe("Admin Shell & Operational Dashboard — authenticated admin", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("renders dynamic breadcrumbs, single server-guarded badge, KPI links, and operational dashboard", async ({
    page,
  }) => {
    await page.goto("/en/admin/dashboard");

    // Breadcrumb trail present in AdminHeader
    const breadcrumbNav = page.getByRole("navigation", {
      name: /Breadcrumb/i,
    });
    await expect(breadcrumbNav).toBeVisible();
    await expect(breadcrumbNav).toContainText("Overview");

    // Single Server-Guarded badge across the entire page (header only, not duplicated)
    const guardedBadges = page.getByText("Server-Guarded", { exact: true });
    expect(await guardedBadges.count()).toBeLessThanOrEqual(1);

    // Static Security Foundation block must no longer exist
    await expect(
      page.getByText("Security Foundation & Architecture Verification"),
    ).toHaveCount(0);

    // Operational Attention Queue & Recent Audit sections rendered
    await expect(page.getByText("Actionable Attention Queue")).toBeVisible();
    await expect(page.getByText("Recent Administrative Activity")).toBeVisible();

    // Navigate via Users KPI link and verify breadcrumbs update dynamically
    const usersKpi = page.locator('a[href$="/admin/users"]').first();
    await expect(usersKpi).toBeVisible();
    await usersKpi.click();
    await expect(page).toHaveURL(/\/en\/admin\/users/);
    await expect(breadcrumbNav).toContainText("Users");
  });

  test("opens Quick Search via Ctrl+K, filters permitted pages, and navigates", async ({
    page,
  }) => {
    await page.goto("/en/admin/dashboard");

    await page.keyboard.press("Control+k");
    const searchInput = page.getByPlaceholder(/Search users, providers/i);
    await expect(searchInput).toBeVisible();

    await searchInput.fill("categories");
    const categoriesOption = page
      .getByRole("button", { name: /Categories/i })
      .first();
    await expect(categoriesOption).toBeVisible();
    await categoriesOption.click();

    await expect(page).toHaveURL(/\/en\/admin\/categories/);
  });

  test("opens pending tasks notification popover from header bell", async ({
    page,
  }) => {
    await page.goto("/en/admin/dashboard");

    const bellButton = page.getByRole("button", {
      name: /Pending Administrative Tasks/i,
    });
    await expect(bellButton).toBeVisible();
    await bellButton.click();

    await expect(page.getByText("Actionable Pending Tasks")).toBeVisible();
  });

  test("renders branded Admin 404 inside shell for unknown admin routes", async ({
    page,
  }) => {
    const response = await page.goto("/en/admin/does-not-exist-404");
    expect(response?.status()).toBe(404);
    await expect(page.getByTestId("admin-not-found")).toBeVisible();
    await expect(page.getByText("Admin Page Not Found").first()).toBeVisible();
  });

  test("supports Arabic RTL directionality and mobile sidebar drawer cleanly", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/ar/admin/dashboard");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByText("طابور المهام الفورية")).toBeVisible();

    if (isMobile) {
      const menuBtn = page.getByRole("button", {
        name: /فتح القائمة الإدارية/i,
      });
      await expect(menuBtn).toBeVisible();
      await menuBtn.click();
      await expect(page.getByText("إدارة المنصة")).toBeVisible();
    }
  });
});
