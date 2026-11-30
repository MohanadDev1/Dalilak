import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ROUTES } from "@/lib/constants";
import {
  extractLocaleAndPath,
  sanitizeRedirectPath,
} from "@/lib/supabase/middleware";

describe("sanitizeRedirectPath", () => {
  it("blocks protocol-relative, external, backslash, and scheme-based open redirects", () => {
    const maliciousInputs = [
      "//evil.com",
      "//evil.com/admin",
      "https://evil.com/phish",
      "http://evil.com",
      "\\evil",
      "/\\evil.com",
      "\\\\evil.com\\share",
      "javascript:alert(1)",
      "evil.com/dashboard",
      "   //evil.com   ",
      "",
      "   ",
      null,
      undefined,
    ];

    for (const candidate of maliciousInputs) {
      assert.equal(
        sanitizeRedirectPath(candidate),
        ROUTES.customer.root,
        `expected malicious redirect "${String(candidate)}" to fall back`,
      );
    }
  });

  it("blocks guest-only auth paths to prevent redirect loops while allowing reset-password recovery", () => {
    assert.equal(sanitizeRedirectPath("/login"), ROUTES.customer.root);
    assert.equal(sanitizeRedirectPath("/ar/login?next=/admin"), ROUTES.customer.root);
    assert.equal(sanitizeRedirectPath("/en/register"), ROUTES.customer.root);
    assert.equal(sanitizeRedirectPath("/en/forgot-password"), ROUTES.customer.root);
    // Recovery callbacks intentionally redirect authenticated sessions to `/reset-password`
    assert.equal(sanitizeRedirectPath("/ar/reset-password"), "/reset-password");
  });

  it("preserves safe internal paths and query parameters while stripping locale and hash", () => {
    assert.equal(
      sanitizeRedirectPath("/ar/customer/requests/new?serviceId=abc-123"),
      "/customer/requests/new?serviceId=abc-123",
    );
    assert.equal(
      sanitizeRedirectPath("/en/admin/users?page=2&status=active#section"),
      "/admin/users?page=2&status=active",
    );
    assert.equal(sanitizeRedirectPath("/profile/edit"), "/profile/edit");
  });

  it("uses custom fallback when provided", () => {
    assert.equal(sanitizeRedirectPath("https://evil.com", "/"), "/");
    assert.equal(sanitizeRedirectPath("/ar/login", "/services"), "/services");
  });
});

describe("extractLocaleAndPath", () => {
  it("extracts supported locale prefixes and defaults cleanly", () => {
    assert.deepEqual(extractLocaleAndPath("/ar/admin/users"), {
      locale: "ar",
      pathnameWithoutLocale: "/admin/users",
    });
    assert.deepEqual(extractLocaleAndPath("/en"), {
      locale: "en",
      pathnameWithoutLocale: "/",
    });
    assert.deepEqual(extractLocaleAndPath("/search"), {
      locale: "ar",
      pathnameWithoutLocale: "/search",
    });
  });
});
