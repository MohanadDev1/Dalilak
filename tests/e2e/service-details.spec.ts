import { expect, test } from "@playwright/test";

import {
  SAFE_MAILTO_HREF,
  SAFE_TEL_HREF,
  SAFE_WHATSAPP_HREF,
  expectNoHorizontalOverflow,
  firstLinkHref,
} from "./helpers";

const SERVICE_LINK =
  "main a[href^='/en/services/']:not([href='/en/services'])";

test.describe("Service details", () => {
  test("services listing loads", async ({ page }) => {
    const response = await page.goto("/en/services");
    expect(response?.status()).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("opening a listed service shows details, provider identity and request action", async ({
    page,
  }) => {
    await page.goto("/en/services");
    const href = await firstLinkHref(page, SERVICE_LINK);
    test.skip(
      !href,
      "No published services are listed in the connected database — details page was NOT exercised.",
    );

    await page.goto(href as string);
    await expect(page).toHaveURL(/\/en\/services\/[^/]+$/);
    await expect(page.locator("h1").first()).toBeVisible();

    // Provider is identifiable and the request action is present.
    await expect(page.locator("a[href*='/providers/']").first()).toBeVisible();
    await expect(
      page
        .getByRole("link", { name: /request this service/i })
        .or(page.getByRole("button", { name: /request this service/i }))
        .or(page.getByText(/currently marked unavailable|not accepting/i))
        .or(page.getByRole("link", { name: /edit/i }))
        .first(),
    ).toBeVisible();
  });

  test("service detail contact links are valid and the page never leaks raw numbers", async ({
    page,
  }) => {
    await page.goto("/en/services");
    const href = await firstLinkHref(page, SERVICE_LINK);
    test.skip(!href, "No published services available to inspect.");

    await page.goto(href as string);

    const hrefs = await page
      .locator("a[href^='tel:'], a[href*='wa.me'], a[href^='mailto:']")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href") ?? ""));

    for (const link of hrefs) {
      if (link.startsWith("tel:")) expect(link).toMatch(SAFE_TEL_HREF);
      else if (link.includes("wa.me")) expect(link).toMatch(SAFE_WHATSAPP_HREF);
      else expect(link).toMatch(SAFE_MAILTO_HREF);
    }
  });

  test("guest request action leads to sign-in rather than an error", async ({
    page,
  }) => {
    await page.goto("/en/services");
    const href = await firstLinkHref(page, SERVICE_LINK);
    test.skip(!href, "No published services available.");

    await page.goto(href as string);
    const request = page.getByRole("link", { name: /request this service/i }).first();
    test.skip(
      (await request.count()) === 0,
      "Service shows no request link (provider unavailable) — guest redirect not exercised.",
    );

    await request.click();
    await expect(page).toHaveURL(/\/en\/(login|customer\/requests\/new)/);
  });

  test("unknown service id renders the not-found page", async ({ page }) => {
    const response = await page.goto(
      "/en/services/00000000-0000-0000-0000-000000000000",
    );
    // Routes with a Suspense `loading.tsx` boundary stream HTTP 200 to browsers
    // while rendering the 404 UI and injecting `<meta name="robots" content="noindex">`.
    expect([200, 404]).toContain(response?.status());
    await expect(page.getByText("404", { exact: true })).toBeVisible();
    await expect(page.getByText("Page Not Found")).toBeVisible();
    await expect(
      page.locator('meta[name="robots"][content*="noindex"]').first(),
    ).toBeAttached();
  });

  test("malformed service id does not crash the server", async ({ page }) => {
    const response = await page.goto("/en/services/not-a-valid-id");
    expect([200, 404]).toContain(response?.status());
    await expect(page.getByText("Page Not Found")).toBeVisible();
  });
});
