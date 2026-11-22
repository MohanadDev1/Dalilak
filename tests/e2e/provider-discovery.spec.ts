import { expect, test } from "@playwright/test";

import {
  SAFE_MAILTO_HREF,
  SAFE_TEL_HREF,
  SAFE_WHATSAPP_HREF,
  expectNoHorizontalOverflow,
  firstLinkHref,
} from "./helpers";

test.describe("Visitor journey — homepage and search", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`homepage renders hero, navbar search and how-it-works (${locale})`, async ({
      page,
    }) => {
      const response = await page.goto(`/${locale}`);
      expect(response?.status()).toBe(200);

      await expect(page.locator("h1").first()).toBeVisible();
      // Central hero search form was replaced by the expanding navbar search icon (T-044).
      await expect(page.locator("main").getByRole("search")).toHaveCount(0);
      await expect(
        page.locator('header button[aria-controls="navbar-search-panel"]').first(),
      ).toBeVisible();
      await expect(
        page.locator("main a[href$='/services']").first(),
      ).toBeVisible();

      // Primary + secondary hero actions are links, not dead buttons.
      const discover = await firstLinkHref(page, "main a[href$='/services']");
      expect(discover).toContain("/services");

      await expectNoHorizontalOverflow(page);
    });
  }

  test("homepage navbar search expands and navigates to the search page with the query", async ({
    page,
  }) => {
    await page.goto("/en");
    const trigger = page
      .locator('header button[aria-controls="navbar-search-panel"]')
      .first();
    await trigger.click();

    const input = page.getByRole("searchbox").first();
    await expect(input).toBeVisible();
    await input.fill("design");
    await input.press("Enter");

    await expect(page).toHaveURL(
      /\/en\/(search|services|providers)\?.*q=design/,
      { timeout: 30_000 },
    );
  });

  test("search page accepts a query and shows a result or empty state", async ({
    page,
  }) => {
    await page.goto("/en/search?q=design");
    await expect(page.getByRole("searchbox").first()).toHaveValue("design");

    // Either real results or the explicit "no results" state — never a blank page.
    const resultsOrEmpty = page
      .locator("main")
      .getByText(/No Matching Results Found|Services \(|Providers \(|All Results \(/)
      .first();
    await expect(resultsOrEmpty).toBeVisible({ timeout: 20_000 });
  });

  test("search page without a query offers category browsing", async ({
    page,
  }) => {
    await page.goto("/en/search");
    await expect(
      page.getByText("Start Exploring Services & Specialists"),
    ).toBeVisible();
  });
});

test.describe("Visitor journey — provider discovery and profile", () => {
  test("providers directory loads", async ({ page }) => {
    const response = await page.goto("/en/providers");
    expect(response?.status()).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("opening a listed provider shows the public profile and contact card", async ({
    page,
  }) => {
    await page.goto("/en/providers");

    const href = await firstLinkHref(
      page,
      "main a[href^='/en/providers/']:not([href='/en/providers'])",
    );
    test.skip(
      !href,
      "No published providers are listed in the connected database — profile page was NOT exercised.",
    );

    await page.goto(href as string);
    await expect(page).toHaveURL(/\/en\/providers\/[^/]+$/);
    await expect(page.locator("h1").first()).toBeVisible();

    // The contact card always offers a request path (or an unavailable notice).
    await expect(page.getByText("Contact & Service Request")).toBeVisible();
  });

  test("public contact links on provider profiles are well-formed (privacy-safe)", async ({
    page,
  }) => {
    await page.goto("/en/providers");
    const href = await firstLinkHref(
      page,
      "main a[href^='/en/providers/']:not([href='/en/providers'])",
    );
    test.skip(!href, "No published providers available to inspect.");

    await page.goto(href as string);

    for (const tel of await page.locator("a[href^='tel:']").evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("href") ?? ""),
    )) {
      expect(tel).toMatch(SAFE_TEL_HREF);
    }
    for (const wa of await page
      .locator("a[href*='wa.me']")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href") ?? ""))) {
      expect(wa).toMatch(SAFE_WHATSAPP_HREF);
    }
    for (const mail of await page
      .locator("a[href^='mailto:']")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href") ?? ""))) {
      expect(mail).toMatch(SAFE_MAILTO_HREF);
    }
  });

  test("unknown provider slug renders the not-found page", async ({ page }) => {
    const response = await page.goto("/en/providers/this-provider-does-not-exist");
    // Dynamic routes with a Suspense `loading.tsx` boundary stream HTTP 200 to
    // browsers while rendering the localized 404 UI and `noindex` robots tag.
    expect([200, 404]).toContain(response?.status());
    await expect(page.getByText("404", { exact: true })).toBeVisible();
    await expect(page.getByText("Page Not Found")).toBeVisible();
    await expect(
      page.locator('meta[name="robots"][content*="noindex"]').first(),
    ).toBeAttached();
  });
});

test.describe("Visitor journey — categories", () => {
  test("categories page loads", async ({ page }) => {
    const response = await page.goto("/en/categories");
    expect(response?.status()).toBe(200);
    await expect(page.locator("h1").first()).toBeVisible();
  });
});
