import { expect, test } from "@playwright/test";

import { expectNoHorizontalOverflow } from "./helpers";

/**
 * Cross-cutting accessibility & responsiveness checks. They run in both the
 * desktop and mobile Playwright projects (see playwright.config.ts).
 */

const PUBLIC_PAGES = ["", "/search", "/providers", "/services", "/categories"];

test.describe("Responsive layout (no horizontal overflow)", () => {
  for (const locale of ["en", "ar"] as const) {
    for (const route of PUBLIC_PAGES) {
      test(`/${locale}${route} fits the viewport`, async ({ page }) => {
        const response = await page.goto(`/${locale}${route}`);
        expect(response?.status()).toBe(200);
        await page.waitForLoadState("networkidle");
        await expectNoHorizontalOverflow(page);
      });
    }
  }
});

test.describe("Language and direction", () => {
  test("English is LTR and Arabic is RTL on the same page", async ({ page }) => {
    await page.goto("/en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");

    await page.goto("/ar");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("root path redirects to a supported locale", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/(ar|en)(\/|$)/);
  });
});

test.describe("Keyboard navigation and labelling", () => {
  test("Tab reaches interactive controls and focus is visible", async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, "Keyboard traversal is asserted on the desktop project.");

    await page.goto("/en");
    for (let step = 0; step < 6; step += 1) {
      await page.keyboard.press("Tab");
    }

    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      return {
        tag: element.tagName,
        outlineWidth: style.outlineWidth,
        outlineStyle: style.outlineStyle,
        boxShadow: style.boxShadow,
      };
    });

    expect(focused, "keyboard focus must land on an element").not.toBeNull();
    const hasIndicator =
      (focused?.outlineStyle !== "none" && focused?.outlineWidth !== "0px") ||
      (focused?.boxShadow ?? "none") !== "none";
    expect(hasIndicator, "focused element needs a visible focus indicator").toBe(
      true,
    );
  });

  test("the navbar search expands with an accessible field and closes on Escape", async ({
    page,
  }) => {
    await page.goto("/en");
    const trigger = page
      .locator('header button[aria-controls="navbar-search-panel"]')
      .first();
    await expect(trigger).toBeVisible();
    await expect(trigger).toHaveAccessibleName(/search/i);

    await trigger.click();
    const search = page.getByRole("searchbox").first();
    await expect(search).toBeVisible();
    await expect(search).toHaveAccessibleName(/search/i);

    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();
  });

  test("icon-only buttons on the homepage expose an accessible name", async ({
    page,
  }) => {
    await page.goto("/en");
    const unnamed = await page.evaluate(() =>
      Array.from(document.querySelectorAll("button")).filter((button) => {
        const name =
          button.getAttribute("aria-label") ||
          button.getAttribute("aria-labelledby") ||
          button.textContent?.trim() ||
          button.getAttribute("title");
        return !name;
      }).length,
    );
    expect(unnamed, "every <button> needs an accessible name").toBe(0);
  });

  test("images have alternative text", async ({ page }) => {
    await page.goto("/en");
    const missingAlt = await page.evaluate(
      () =>
        Array.from(document.querySelectorAll("img")).filter(
          (image) => image.getAttribute("alt") === null,
        ).length,
    );
    expect(missingAlt).toBe(0);
  });
});

test.describe("Reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("content is fully visible immediately when the user prefers reduced motion", async ({
    page,
  }) => {
    await page.goto("/en");
    const hero = page.locator("h1").first();
    await expect(hero).toBeVisible();

    // With reduced motion the entrance animation must not leave content hidden.
    const opacity = await hero.evaluate((node) => {
      let current: HTMLElement | null = node as HTMLElement;
      let min = 1;
      while (current) {
        min = Math.min(min, Number(getComputedStyle(current).opacity));
        current = current.parentElement;
      }
      return min;
    });
    expect(opacity).toBeGreaterThan(0.99);
  });
});

test.describe("Loading and error states", () => {
  test("unknown route renders the localized not-found page (English)", async ({
    page,
  }) => {
    const response = await page.goto("/en/this-route-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByText("Page Not Found")).toBeVisible();
    await expect(page.locator("a[href='/en']").first()).toBeVisible();
  });

  test("unknown route renders the localized not-found page (Arabic)", async ({
    page,
  }) => {
    const response = await page.goto("/ar/this-route-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  });

  test("unsupported locale is not served", async ({ page }) => {
    const response = await page.goto("/fr/login");
    expect([404, 307, 308]).toContain(response?.status() ?? 0);
  });
});

test.describe("AuthShell accessibility & 360px mobile layout", () => {
  for (const locale of ["en", "ar"] as const) {
    test(`/${locale}/login exposes SkipToContentLink targeting #main-content and fits 360px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 360, height: 800 });
      const response = await page.goto(`/${locale}/login`);
      expect(response?.status()).toBe(200);
      await page.waitForLoadState("networkidle");

      const skipLink = page.locator('a[href="#main-content"]').first();
      await expect(skipLink).toHaveCount(1);
      await expect(page.locator("main#main-content")).toBeVisible();

      await page.keyboard.press("Tab");
      await expect(skipLink).toBeFocused();

      await expectNoHorizontalOverflow(page);
    });
  }

  test("honeycomb category grid fits 360px viewport in Arabic RTL without clipping or overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const response = await page.goto("/ar/categories");
    expect(response?.status()).toBe(200);
    await page.waitForLoadState("networkidle");
    await expectNoHorizontalOverflow(page);

    const grid = page.locator('[data-honeycomb-grid="true"]').first();
    if ((await grid.count()) > 0) {
      const box = await grid.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(361);
    }
  });
});
