import { expect, test } from "@playwright/test";

import {
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
} from "./helpers";

const SAMPLE_UUID = "11111111-1111-4111-8111-111111111111";

test.describe("Admin Payments Oversight — access control", () => {
  test("guest is redirected to English login from /en/admin/payments", async ({
    page,
  }) => {
    await page.goto("/en/admin/payments");
    await expectRedirectedToLogin(page, "en");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)payments/);
  });

  test("guest is redirected to Arabic login from /ar/admin/payments", async ({
    page,
  }) => {
    await page.goto("/ar/admin/payments");
    await expectRedirectedToLogin(page, "ar");
  });

  test("guest is redirected from /en/admin/payments/[id]", async ({ page }) => {
    await page.goto(`/en/admin/payments/${SAMPLE_UUID}`);
    await expectRedirectedToLogin(page, "en");
  });

  test("non-admin customer is denied /en/admin/payments and detail routes", async ({
    page,
  }) => {
    requireCredentials("customer");
    await loginAs(page, "customer");

    await page.goto("/en/admin/payments");
    await expect(page).not.toHaveURL(/\/admin/);
    await expect(page).toHaveURL(/error=admin_access_denied/);

    await page.goto(`/en/admin/payments/${SAMPLE_UUID}`);
    await expect(page).not.toHaveURL(/\/admin/);
  });
});

test.describe("Admin Payments Oversight — administrator workflows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("loads English payments oversight console, KPIs, read-only banner, and URL-synced filters", async ({
    page,
  }) => {
    await page.goto("/en/admin/payments");
    await expect(
      page.getByRole("heading", { name: /Payments Oversight/i }),
    ).toBeVisible();
    await expect(page.getByText(/Read-Only Oversight/i).first()).toBeVisible();

    // Ensure no confirm/reject payment mutation buttons exist
    await expect(
      page.getByRole("button", { name: /Confirm Payment|Approve Payment/i }),
    ).toHaveCount(0);

    // Clicking overdue KPI syncs overdue=true into URL
    await page.getByText(/Overdue \(> 48h\)/i).first().click();
    await expect(page).toHaveURL(/overdue=true/);

    const clearBtn = page.getByRole("button", { name: /Clear filters/i });
    if (await clearBtn.isVisible()) {
      await clearBtn.click();
      await expect(page).toHaveURL(/\/en\/admin\/payments$/);
    }
  });

  test("renders Arabic RTL payments oversight console cleanly on desktop and mobile", async ({
    page,
  }) => {
    await page.goto("/ar/admin/payments");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("heading", { name: /مراقبة المدفوعات وإيصالات التحويل/ }),
    ).toBeVisible();
  });
});
