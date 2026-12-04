import { expect, test } from "@playwright/test";

test.describe("WP04 — Transaction Deadlines & Server Time API (Read-Only)", () => {
  test("GET /api/time returns valid authoritative UTC timestamp with no-store cache headers", async ({
    request,
  }) => {
    const res = await request.get("/api/time");
    expect(res.status()).toBe(200);

    const cacheControl = res.headers()["cache-control"] ?? "";
    expect(cacheControl.toLowerCase()).toContain("no-store");

    const body = (await res.json()) as { serverNow?: string };
    expect(typeof body.serverNow).toBe("string");
    const parsedMs = Date.parse(body.serverNow ?? "");
    expect(Number.isFinite(parsedMs)).toBe(true);
    // Server time should be within 5 minutes of test runner UTC clock
    expect(Math.abs(Date.now() - parsedMs)).toBeLessThan(5 * 60 * 1000);
  });

  test("Cron endpoint /api/cron/process-transaction-deadlines fails closed without Bearer CRON_SECRET", async ({
    request,
  }) => {
    const getRes = await request.get("/api/cron/process-transaction-deadlines");
    expect([401, 503]).toContain(getRes.status());

    const postRes = await request.post("/api/cron/process-transaction-deadlines", {
      headers: {
        Authorization: "Bearer invalid-test-secret",
      },
    });
    expect([401, 503]).toContain(postRes.status());
  });

  test("Admin settings route remains protected for anonymous visitors", async ({
    page,
  }) => {
    await page.goto("/ar/admin/settings");
    await expect(page).toHaveURL(/\/ar\/(login|admin)/);
    // Must not leak deadline policy save button to unauthenticated visitor
    await expect(page.locator("[data-save-deadline-policy='true']")).toHaveCount(0);
  });
});
