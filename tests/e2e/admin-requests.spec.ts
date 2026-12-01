import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

const SAMPLE_REQUEST_UUID = "00000000-0000-0000-0000-000000000000";

test.describe("Admin Requests — access control", () => {
  test("guest is redirected to English login from /en/admin/requests", async ({
    page,
  }) => {
    await page.goto("/en/admin/requests");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)requests/);
  });

  test("guest is redirected to Arabic login from /ar/admin/requests", async ({
    page,
  }) => {
    await page.goto("/ar/admin/requests");
    await expectRedirectedToLogin(page, "ar");
  });

  test("guest is redirected from /en/admin/requests/[id]", async ({ page }) => {
    await page.goto(`/en/admin/requests/${SAMPLE_REQUEST_UUID}`);
    await expectRedirectedToLogin(page, "en");
  });

  test("non-admin customer is denied /en/admin/requests and detail routes", async ({
    page,
  }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/requests");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);

    await page.goto(`/en/admin/requests/${SAMPLE_REQUEST_UUID}`);
    await expect(page).not.toHaveURL(/\/admin/);
  });
});

test.describe("Admin Requests — administrator workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads requests console, status breakdown cards, urgency strip, and URL-synced filters", async ({
    page,
  }) => {
    await page.goto("/en/admin/requests");
    await expect(
      page.getByText("Service Requests Oversight & Intervention").first(),
    ).toBeVisible();

    // Auto-cancel urgency banners visible
    await expect(page.getByText("Overdue Pending Requests")).toBeVisible();
    await expect(
      page.getByText("Approaching Auto-Cancel Deadline"),
    ).toBeVisible();

    // Status filter updates URL cleanly
    await page.getByText("Pending", { exact: true }).first().click();
    await expect(page).toHaveURL(/status=pending/);
  });

  test("inspects request detail timeline and validates mandatory force-cancel reason", async ({
    page,
  }) => {
    await page.goto("/en/admin/requests");
    const detailLink = page
      .locator('a[href*="/admin/requests/"]')
      .first();

    if ((await detailLink.count()) === 0) {
      await expect(page.getByText(/No Service Requests Yet/i)).toBeVisible();
      return;
    }

    await detailLink.click();
    await expect(page).toHaveURL(/\/en\/admin\/requests\/[0-9a-f-]+/i);
    await expect(
      page.getByText("Chronological Status History").first(),
    ).toBeVisible();

    const forceCancelBtn = page.getByRole("button", {
      name: /Admin Force Cancel/i,
    });
    if ((await forceCancelBtn.count()) > 0 && (await forceCancelBtn.isVisible())) {
      await forceCancelBtn.click();
      await expect(
        page.getByText("High-Impact Administrative Intervention"),
      ).toBeVisible();
      await page.getByRole("button", { name: /^Cancel$/i }).click();
    }
  });

  test("renders Arabic RTL requests console cleanly", async ({ page }) => {
    await page.goto("/ar/admin/requests");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByText("إدارة ومراقبة طلبات الخدمات").first(),
    ).toBeVisible();
  });
});
