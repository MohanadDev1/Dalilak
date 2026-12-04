import { expect, test } from "@playwright/test";

test.describe("WP06 — Trust Engine, Trust Center & Admin Console Security (Read-Only)", () => {
  test("Arabic Admin Trust & Safety console redirects unauthenticated visitors and leaks zero ledger data", async ({
    page,
  }) => {
    await page.goto("/ar/admin/trust-safety");
    await expect(page).toHaveURL(/\/ar\/login/);
    await expect(page.locator("[data-admin-trust-console='true']")).toHaveCount(0);
  });

  test("English Admin Trust & Safety console redirects unauthenticated visitors", async ({
    page,
  }) => {
    await page.goto("/en/admin/trust-safety");
    await expect(page).toHaveURL(/\/en\/login/);
    await expect(page.locator("[data-admin-trust-console='true']")).toHaveCount(0);
  });

  test("User Trust Center requires authentication in both locales", async ({
    page,
  }) => {
    await page.goto("/ar/customer/trust-center");
    await expect(page).toHaveURL(/\/ar\/login/);
    await expect(page.locator("[data-user-trust-center='true']")).toHaveCount(0);

    await page.goto("/en/customer/trust-center");
    await expect(page).toHaveURL(/\/en\/login/);
    await expect(page.locator("[data-user-trust-center='true']")).toHaveCount(0);
  });

  test("Trust enforcement reconciliation Cron endpoint fails closed without valid CRON_SECRET", async ({
    request,
  }) => {
    const res = await request.get("/api/cron/reconcile-trust-enforcement");
    expect([401, 503]).toContain(res.status());

    const postRes = await request.post("/api/cron/reconcile-trust-enforcement", {
      headers: { Authorization: "Bearer invalid-secret-token" },
    });
    expect([401, 503]).toContain(postRes.status());
  });
});
