import { expect, test } from "@playwright/test";

/**
 * WP02 — Read-Only Security, Routing, and Direct API Enforcement E2E Tests
 *
 * Non-destructive verification against the built application server:
 * - Unauthenticated access to `/api/provider/readiness` returns 401 + `no-store`.
 * - Unauthenticated access to `POST /api/ai/provider/service-draft` returns 401 + `no-store`.
 * - Protected provider service creation/management routes in both Arabic (RTL) and
 *   English (LTR) fail-closed to localized login redirects without rendering create forms.
 */
test.describe("WP02 — Provider Readiness API & Protected Route Security", () => {
  test("blocks unauthenticated requests to GET /api/provider/readiness with 401 and no-store", async ({
    request,
  }) => {
    const res = await request.get("/api/provider/readiness", {
      maxRedirects: 0,
    });
    expect(res.status()).toBe(401);
    const cacheControl = res.headers()["cache-control"] ?? "";
    expect(cacheControl.toLowerCase()).toContain("no-store");
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(body.error?.code).toBe("UNAUTHORIZED");
  });

  test("blocks unauthenticated direct POST to /api/ai/provider/service-draft with 401", async ({
    request,
  }) => {
    const res = await request.post("/api/ai/provider/service-draft", {
      data: {
        prompt: "أقدم دروس خصوصية في الرياضيات",
        locale: "ar",
      },
      maxRedirects: 0,
    });
    expect(res.status()).toBe(401);
    const cacheControl = res.headers()["cache-control"] ?? "";
    expect(cacheControl.toLowerCase()).toContain("no-store");
  });

  test("protects Arabic and English service creation routes (/ar & /en) for unauthenticated users", async ({
    request,
  }) => {
    for (const locale of ["ar", "en"] as const) {
      const res = await request.get(`/${locale}/provider/services/new`, {
        maxRedirects: 0,
      });
      expect([302, 303, 307, 308]).toContain(res.status());
      const location = res.headers()["location"] ?? "";
      expect(location).toContain(`/${locale}/login`);
    }
  });

  test("protects Arabic and English provider dashboard and payment methods routes", async ({
    request,
  }) => {
    for (const route of [
      "/ar/provider/dashboard",
      "/en/provider/dashboard",
      "/ar/provider/payment-methods",
      "/en/provider/payment-methods",
    ]) {
      const res = await request.get(route, { maxRedirects: 0 });
      expect([302, 303, 307, 308]).toContain(res.status());
    }
  });

  test("renders Arabic (RTL) and English (LTR) mobile layouts without horizontal overflow", async ({
    page,
  }) => {
    for (const { locale, dir } of [
      { locale: "ar", dir: "rtl" },
      { locale: "en", dir: "ltr" },
    ] as const) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/${locale}/provider/services/new`, {
        waitUntil: "domcontentloaded",
      });
      await expect(page).toHaveURL(new RegExp(`/${locale}/login`));
      const htmlDir = await page.locator("html").getAttribute("dir");
      const htmlLang = await page.locator("html").getAttribute("lang");
      expect(htmlDir).toBe(dir);
      expect(htmlLang).toBe(locale);

      const overflowPx = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflowPx).toBeLessThanOrEqual(2);
    }
  });
});
