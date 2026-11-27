import { expect, test, type Page } from "@playwright/test";

/**
 * Shared helpers for Dalilak end-to-end tests.
 *
 * Authenticated scenarios are opt-in. When credentials are missing the test is
 * SKIPPED with an explicit reason, so a report can never show a pass for a flow
 * that was not executed.
 */

export type TestRole = "customer" | "provider" | "admin";

export interface Credentials {
  email: string;
  password: string;
}

export function getCredentials(role: TestRole): Credentials | null {
  const prefix = `E2E_${role.toUpperCase()}`;
  const email = process.env[`${prefix}_EMAIL`]?.trim();
  const password = process.env[`${prefix}_PASSWORD`];
  return email && password ? { email, password } : null;
}

/** Skips the current test unless credentials for every given role exist. */
export function requireCredentials(...roles: TestRole[]): void {
  for (const role of roles) {
    test.skip(
      !getCredentials(role),
      `E2E_${role.toUpperCase()}_EMAIL / E2E_${role.toUpperCase()}_PASSWORD not set — authenticated ${role} flow was NOT executed.`,
    );
  }
}

/** Skips the current test unless data-mutating tests were explicitly allowed. */
export function requireWriteAccess(): void {
  test.skip(
    process.env.E2E_ALLOW_WRITES !== "1",
    "E2E_ALLOW_WRITES=1 not set — this test creates/updates data and was NOT executed.",
  );
}

export async function loginAs(
  page: Page,
  role: TestRole,
  locale: "en" | "ar" = "en",
): Promise<void> {
  const credentials = getCredentials(role);
  if (!credentials) {
    throw new Error(`Missing E2E credentials for role "${role}".`);
  }

  await page.goto(`/${locale}/login`);
  await page.locator("#login-email").fill(credentials.email);
  await page.locator("#login-password").fill(credentials.password);
  await page.locator('button[type="submit"]').click();
  await page.waitForURL((url) => !url.pathname.endsWith("/login"), {
    timeout: 30_000,
  });
}

/** Asserts the page never scrolls horizontally (responsive-layout smoke check). */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  // 1px tolerance for sub-pixel rounding.
  expect(overflow, "page must not overflow horizontally").toBeLessThanOrEqual(1);
}

/** Returns the href of the first matching link, or null when the page has none. */
export async function firstLinkHref(
  page: Page,
  selector: string,
): Promise<string | null> {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return null;
  return locator.getAttribute("href");
}

/** Asserts the current URL is the localized login page carrying a `next` param. */
export async function expectRedirectedToLogin(
  page: Page,
  locale: "en" | "ar" = "en",
): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/${locale}/login(\\?|$)`));
}

/** Valid public phone/WhatsApp/email link shapes produced by the contact module. */
export const SAFE_TEL_HREF = /^tel:\+?\d{7,15}$/;
export const SAFE_WHATSAPP_HREF = /^https:\/\/wa\.me\/[1-9]\d{7,14}(\?text=[^\s]*)?$/;
export const SAFE_MAILTO_HREF = /^mailto:[^\s@?]+@[^\s@?]+\.[^\s@?]+(\?subject=[^\s]*)?$/;
