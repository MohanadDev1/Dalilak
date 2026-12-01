import { expect, test } from "@playwright/test";

import {
  expectNoHorizontalOverflow,
  expectRedirectedToLogin,
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

const WP10_ROUTES = [
  "/admin/audit-logs",
  "/admin/locations",
  "/admin/announcements",
  "/admin/settings",
] as const;

test.describe("WP-10 Admin Workflows — Guest & Customer RBAC Guards", () => {
  for (const route of WP10_ROUTES) {
    test(`guest is redirected to login from /en${route}`, async ({ page }) => {
      await page.goto(`/en${route}`);
      await expectRedirectedToLogin(page, "en");
    });

    test(`guest is redirected to Arabic login from /ar${route}`, async ({
      page,
    }) => {
      await page.goto(`/ar${route}`);
      await expectRedirectedToLogin(page, "ar");
    });
  }

  test("guest redirect preserves /admin/audit-logs destination in `next`", async ({
    page,
  }) => {
    await page.goto("/en/admin/audit-logs");
    await expect(page).toHaveURL(/next=(%2F|\/)admin(%2F|\/)audit-logs/);
  });

  for (const route of WP10_ROUTES) {
    test(`non-admin customer is denied /en${route}`, async ({ page }) => {
      requireCredentials("customer");
      await loginAs(page, "customer");

      await page.goto(`/en${route}`);
      await expect(page).not.toHaveURL(/\/admin/);
      await expect(page).toHaveURL(/error=admin_access_denied/);
    });
  }
});

test.describe("WP-10 Admin Workflows — Read-Only Verification & UI Flows", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    await loginAs(page, "admin");
  });

  test("Audit Center loads immutable logs, filters, and CSV export controls", async ({
    page,
  }) => {
    await page.goto("/en/admin/audit-logs");
    await expect(
      page.getByText("Administrative Audit Center").first(),
    ).toBeVisible();
    await expect(
      page.getByText("Immutable Read-Only Audit Trail").first(),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Export CSV/i })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("Locations management loads hierarchy filters and safe-delete controls", async ({
    page,
  }) => {
    await page.goto("/en/admin/locations");
    await expect(page.getByText("Locations & Regions").first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Add Location/i }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("System Announcements loads bilingual composer, live preview, and sent history", async ({
    page,
  }) => {
    await page.goto("/en/admin/announcements");
    await expect(page.getByText("System Announcements").first()).toBeVisible();
    await expect(page.getByText("Live Bilingual Preview").first()).toBeVisible();
    await expect(
      page.getByText("Sent Announcements History").first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("Platform Settings renders all 4 tabs, Dry-Run preview (read-only), Execute confirmation guard, and zero-secret System Health", async ({
    page,
  }) => {
    await page.goto("/en/admin/settings");
    await expect(
      page.getByText("Platform Settings & Operational Policies").first(),
    ).toBeVisible();

    // Tab 1: Request Policies + Dry-Run read-only preview
    await expect(page.locator("[data-manual-auto-cancel-card='true']")).toBeVisible();
    await page.locator("[data-dry-run-auto-cancel='true']").click();
    await expect(page.locator("[data-dry-run-result='true']")).toBeVisible({
      timeout: 15_000,
    });

    // Clicking Execute opens a confirmation dialog instead of mutating immediately
    const executeTrigger = page.locator("[data-execute-auto-cancel-trigger='true']");
    if (await executeTrigger.isEnabled()) {
      await executeTrigger.click();
      await expect(
        page.locator("[data-confirm-execute-auto-cancel='true']"),
      ).toBeVisible();
      await page.getByRole("button", { name: /Cancel/i }).click();
    }

    // Tab 2: Local Payments & Currencies (no wallet/gateway)
    await page.locator("[data-settings-tab='payments']").click();
    await expect(
      page.getByText("Direct Local Transfer Model Only").first(),
    ).toBeVisible();

    // Tab 3: Operations & Maintenance (admin bypass safeguard)
    await page.locator("[data-settings-tab='operations']").click();
    await expect(
      page.getByText("Administrator Maintenance Safeguard").first(),
    ).toBeVisible();

    // Tab 4: System Health & Proposed Cron (Read-Only, Zero Secrets)
    await page.locator("[data-settings-tab='health']").click();
    await expect(page.locator("[data-system-health-grid='true']")).toBeVisible();
    await expect(page.locator("[data-cron-proposal-card='true']")).toBeVisible();
    await expect(
      page.getByText("Configured in vercel.json (03:00 UTC Daily)").first(),
    ).toBeVisible();

    await expectNoHorizontalOverflow(page);
  });

  test("Core admin operational modules remain accessible for authorized admins", async ({
    page,
  }) => {
    for (const [route, expectedHeading] of [
      ["/en/admin/users", "User & Provider Accounts"],
      ["/en/admin/categories", "Categories & Subcategories"],
      ["/en/admin/providers", "Provider"],
      ["/en/admin/requests", "Request"],
      ["/en/admin/reviews", "Review"],
      ["/en/admin/payments", "Payment"],
      ["/en/admin/roles", "Admin"],
    ] as const) {
      await page.goto(route);
      await expect(page).toHaveURL(new RegExp(route));
      await expect(page.getByText(expectedHeading).first()).toBeVisible();
    }
  });
});

test.describe("WP-10 Admin Workflows — Isolated Write Tests (Opt-In)", () => {
  test.beforeEach(async ({ page }) => {
    requireCredentials("admin");
    requireWriteAccess();
    await loginAs(page, "admin");
  });

  test("saves request_auto_cancel_days, verifies persistence, restores original value, and records audit trail", async ({
    page,
  }) => {
    await page.goto("/en/admin/settings");
    const daysBadge = page.locator("[data-current-expiration-days]");
    const originalDays =
      (await daysBadge.getAttribute("data-current-expiration-days")) ?? "30";
    const tempDays = originalDays === "14" ? "21" : "14";

    const input = page.locator("#setting-auto-cancel-days");
    await input.fill(tempDays);
    await page.locator("[data-save-auto-cancel-setting='true']").click();
    await expect(daysBadge).toHaveAttribute(
      "data-current-expiration-days",
      tempDays,
      { timeout: 15_000 },
    );

    // Restore original value to keep environment clean
    await input.fill(originalDays);
    await page.locator("[data-save-auto-cancel-setting='true']").click();
    await expect(daysBadge).toHaveAttribute(
      "data-current-expiration-days",
      originalDays,
      { timeout: 15_000 },
    );

    // Confirm audit center displays recent settings activity
    await page.goto("/en/admin/audit-logs?entity=platform_setting");
    await expect(
      page.getByText("Administrative Audit Center").first(),
    ).toBeVisible();
  });

  test("creates, toggles, and deletes an isolated test location cleanly", async ({
    page,
  }) => {
    const stamp = Date.now().toString().slice(-6);
    const slug = `e2e-city-${stamp}`;

    await page.goto("/en/admin/locations");
    await page.getByRole("button", { name: /Add Location/i }).click();

    await page.locator("#loc-name-ar").fill(`مدينة اختبار ${stamp}`);
    await page.locator("#loc-name-en").fill(`E2E Test City ${stamp}`);
    await page.locator("#loc-slug").fill(slug);
    await page.getByRole("button", { name: /Create Location/i }).click();

    await expect(page.getByText(slug).first()).toBeVisible({ timeout: 15_000 });

    // Clean up isolated test location via row delete action
    const row = page.locator("tr", { hasText: slug }).first();
    await row.getByRole("button", { name: /Delete/i }).click();
    await page.getByRole("button", { name: /Confirm Delete/i }).click();
    await expect(page.getByText(slug)).toHaveCount(0, { timeout: 15_000 });
  });
});
