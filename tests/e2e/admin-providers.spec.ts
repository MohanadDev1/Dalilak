import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

const SAMPLE_PROVIDER_UUID = "00000000-0000-0000-0000-000000000000";

test.describe("Admin Providers — access control", () => {
  test("guest is redirected to English login from /en/admin/providers", async ({
    page,
  }) => {
    await page.goto("/en/admin/providers");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)providers/);
  });

  test("guest is redirected to Arabic login from /ar/admin/providers", async ({
    page,
  }) => {
    await page.goto("/ar/admin/providers");
    await expectRedirectedToLogin(page, "ar");
  });

  test("guest is redirected from /en/admin/providers/[id]", async ({ page }) => {
    await page.goto(`/en/admin/providers/${SAMPLE_PROVIDER_UUID}`);
    await expectRedirectedToLogin(page, "en");
  });

  test("non-admin customer is denied /en/admin/providers and detail routes", async ({
    page,
  }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/providers");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);

    await page.goto(`/en/admin/providers/${SAMPLE_PROVIDER_UUID}`);
    await expect(page).not.toHaveURL(/\/admin/);
  });
});

test.describe("Admin Providers — administrator workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads providers directory, review queue, and pending qualifications tabs", async ({
    page,
  }) => {
    await page.goto("/en/admin/providers");
    await expect(
      page.getByText("Provider Verification & Qualifications").first(),
    ).toBeVisible();

    // Switch to Verification Queue tab
    await page.getByRole("tab", { name: /Verification Queue/i }).click();
    await expect(page).toHaveURL(/tab=queue/);

    // Switch to Pending Qualifications tab
    await page.getByRole("tab", { name: /Pending Qualifications/i }).click();
    await expect(page).toHaveURL(/tab=qualifications/);

    // Switch back to All Providers & filter by pending status
    await page.getByRole("tab", { name: /All Providers/i }).click();
    await page
      .getByRole("button", { name: /Pending Review/i })
      .first()
      .click();
    await expect(page).toHaveURL(/status=pending/);
  });

  test("loads Arabic RTL providers console cleanly", async ({ page }) => {
    await page.goto("/ar/admin/providers");
    await expect(
      page.getByText("مراجعة وتوثيق مقدمي الخدمات").first(),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("inspects a provider detail page and validates mandatory rejection reason", async ({
    page,
  }) => {
    await page.goto("/en/admin/providers");
    const detailLink = page
      .locator('a[href*="/admin/providers/"]')
      .first();

    if ((await detailLink.count()) === 0) {
      // Empty state rendered cleanly when no providers exist in the test DB
      await expect(page.getByText(/No Matching Providers/i)).toBeVisible();
      return;
    }

    await detailLink.click();
    await expect(page).toHaveURL(/\/en\/admin\/providers\/[0-9a-f-]+/i);
    await expect(
      page.getByText("Verification Status & History").first(),
    ).toBeVisible();

    const rejectBtn = page.getByRole("button", { name: /Reject Verification/i });
    if ((await rejectBtn.count()) > 0 && (await rejectBtn.isVisible())) {
      await rejectBtn.click();
      await page
        .getByRole("button", { name: /Confirm Rejection/i })
        .click();
      await expect(
        page.getByText(/reason is required/i).first(),
      ).toBeVisible();
    }
  });
});
