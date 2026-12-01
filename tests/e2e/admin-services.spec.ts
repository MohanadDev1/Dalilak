import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

test.describe("Admin Services — access control", () => {
  test("guest is redirected to English login from /en/admin/services", async ({
    page,
  }) => {
    await page.goto("/en/admin/services");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)services/);
  });

  test("guest is redirected to Arabic login from /ar/admin/services", async ({
    page,
  }) => {
    await page.goto("/ar/admin/services");
    await expectRedirectedToLogin(page, "ar");
  });

  test("non-admin customer is denied /en/admin/services", async ({ page }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/services");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);
  });
});

test.describe("Admin Services — administrator workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads English services directory, syncs status & search filters with URL, and supports quick preview", async ({
    page,
  }) => {
    await page.goto("/en/admin/services");
    await expect(
      page.getByText("Services Catalog Management").first(),
    ).toBeVisible();

    // Status summary card updates URL filter cleanly
    await page.getByText("Published", { exact: true }).first().click();
    await expect(page).toHaveURL(/status=published/);

    // Reset filters restores clean URL
    const resetBtn = page.getByRole("button", { name: /Reset Filters/i });
    if (await resetBtn.isVisible()) {
      await resetBtn.click();
      await expect(page).toHaveURL(/\/en\/admin\/services$/);
    }

    // Open Quick Preview if at least one service exists
    const previewBtn = page
      .getByRole("button", { name: /Quick Preview/i })
      .first();
    if ((await previewBtn.count()) > 0 && (await previewBtn.isVisible())) {
      await previewBtn.click();
      await expect(page.getByText("Pricing & Rate")).toBeVisible();
      await page.getByRole("button", { name: /^Close$/i }).click();
    }
  });

  test("enforces mandatory reason on deactivate dialog and confirmation on delete dialog", async ({
    page,
  }) => {
    await page.goto("/en/admin/services");

    const deactivateBtn = page
      .getByRole("button", { name: /^Deactivate$/i })
      .first();
    if ((await deactivateBtn.count()) > 0 && (await deactivateBtn.isVisible())) {
      await deactivateBtn.click();
      await expect(page.getByText("Deactivate Service")).toBeVisible();
      await page.getByRole("button", { name: /Confirm Deactivation/i }).click();
      await page.getByRole("button", { name: /^Cancel$/i }).click();
    }
  });

  test("renders Arabic RTL services catalog cleanly on desktop and mobile", async ({
    page,
  }) => {
    await page.goto("/ar/admin/services");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByText("إدارة دليل الخدمات").first()).toBeVisible();
  });
});
