import { expect, test } from "@playwright/test";

import {
  loginAs,
  requireCredentials,
  requireWriteAccess,
} from "./helpers";

test.describe("Provider Favorites (WP-03) — Guest Access & Open-Redirect Protection", () => {
  test("guest is redirected from /en/customer/favorites to login with favorite_provider reason", async ({
    page,
  }) => {
    await page.goto("/en/customer/favorites");
    await expect(page).toHaveURL(/\/en\/login/);

    const url = new URL(page.url());
    expect(url.searchParams.get("reason")).toBe("favorite_provider");
    expect(url.searchParams.get("next")).toBe("/customer/favorites");
    await expect(
      page.getByText(/Sign in to save providers to your favorites/i),
    ).toBeVisible();
  });

  test("guest is redirected from /ar/customer/favorites to Arabic login with RTL notice", async ({
    page,
  }) => {
    await page.goto("/ar/customer/favorites");
    await expect(page).toHaveURL(/\/ar\/login/);

    const url = new URL(page.url());
    expect(url.searchParams.get("reason")).toBe("favorite_provider");
    await expect(
      page.getByText(/سجّل دخولك لحفظ مقدمي الخدمات في المفضلة/),
    ).toBeVisible();
  });

  test("login ignores external open-redirect targets for favorite_provider flow", async ({
    page,
  }) => {
    await page.goto(
      "/en/login?reason=favorite_provider&next=https://evil.example.com/phish",
    );
    await expect(page).toHaveURL(/\/en\/login/);
    expect(new URL(page.url()).hostname).not.toBe("evil.example.com");
    await expect(
      page.getByText(/Sign in to save providers to your favorites/i),
    ).toBeVisible();
    // No rendered anchor href or form input value should carry the external evil URL
    await expect(page.locator("a[href*='evil.example.com']")).toHaveCount(0);
    await expect(page.locator("input[value*='evil.example.com']")).toHaveCount(0);
  });

  test("services discovery cards do NOT display provider favorite heart buttons", async ({
    page,
  }) => {
    await page.goto("/en/services");
    await expect(page.locator("[data-provider-favorite-button='true']")).toHaveCount(0);
  });

  test("guest clicking favorite heart on /en/providers redirects safely to login with return path", async ({
    page,
  }) => {
    await page.goto("/en/providers");
    const firstHeart = page
      .locator("[data-provider-favorite-button='true']")
      .first();

    // Only assert click-redirect if at least one published provider is currently listed
    if ((await firstHeart.count()) > 0) {
      await firstHeart.click();
      await expect(page).toHaveURL(/\/en\/login/);
      const url = new URL(page.url());
      expect(url.searchParams.get("reason")).toBe("favorite_provider");
      expect(url.searchParams.get("next")).toMatch(/^\/providers/);
    }
  });
});

test.describe("Provider Favorites (WP-03) — Authenticated Staging Flow (opt-in)", () => {
  test("authenticated customer saves a provider, reloads, views on /customer/favorites, and removes cleanly", async ({
    page,
  }) => {
    requireCredentials("customer");
    requireWriteAccess();

    await loginAs(page, "customer");
    await page.goto("/en/providers");

    const heartBtn = page
      .locator("[data-provider-favorite-button='true']")
      .first();
    await expect(heartBtn).toBeVisible();
    const providerId = await heartBtn.getAttribute("data-provider-id");
    expect(providerId).toBeTruthy();

    // Ensure saved state
    if ((await heartBtn.getAttribute("data-favorited")) !== "true") {
      await heartBtn.click();
      await expect(heartBtn).toHaveAttribute("data-favorited", "true");
    }

    // Persists after reload
    await page.reload();
    const reloadedHeart = page
      .locator(`[data-provider-favorite-button='true'][data-provider-id='${providerId}']`)
      .first();
    await expect(reloadedHeart).toHaveAttribute("data-favorited", "true");

    // Appears in /en/customer/favorites
    await page.goto("/en/customer/favorites");
    await expect(
      page.locator("[data-customer-favorites-page='true']"),
    ).toBeVisible();
    const savedCardHeart = page
      .locator(`[data-provider-favorite-button='true'][data-provider-id='${providerId}']`)
      .first();
    await expect(savedCardHeart).toBeVisible();

    // Remove and confirm cleanup
    await savedCardHeart.click();
    await expect(savedCardHeart).toHaveCount(0);
  });
});
