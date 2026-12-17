import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { NextRequest } from "next/server";

import { GET as getTimeRoute } from "@/app/api/time/route";
import { getLaravelApiConfig, isLaravelTimeAdapterEnabled } from "@/lib/env";
import { scrubSensitiveText } from "@/lib/errors/error-logger";
import {
  resolvePublicSentryDsn,
  resolveServerSentryDsn,
  scrubSentryEvent,
} from "@/lib/errors/sentry-config";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildPrivateNoStoreHeaders,
  enforceBffMutationGuard,
  resolvePreferredLocale,
  resolveSafeRequestId,
} from "@/lib/laravel/headers";
import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";

function withEnv(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void,
): Promise<void> {
  const previous: Record<string, string | undefined> = {};
  for (const key of Object.keys(overrides)) {
    previous[key] = process.env[key];
    const nextVal = overrides[key];
    if (nextVal === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = nextVal;
    }
  }

  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(previous)) {
        const val = previous[key];
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
    });
}

describe("T-SYS-03: Next.js BFF typed server-only Laravel client & error envelope", () => {
  it("declares server-only import and rejects client-side browser execution", async () => {
    const clientSource = fs.readFileSync(
      path.join(process.cwd(), "src/lib/laravel/client.ts"),
      "utf8",
    );
    assert.ok(
      clientSource.startsWith('import "server-only";'),
      "src/lib/laravel/client.ts must import server-only at top of file",
    );

    const globalAny = globalThis as { window?: unknown };
    const prevWindow = globalAny.window;
    globalAny.window = {};
    try {
      await assert.rejects(
        () => laravelFetch("/api/v1/time"),
        /Security Violation/,
      );
      assert.throws(() => getLaravelApiConfig(), /Security Violation/);
      assert.equal(isLaravelTimeAdapterEnabled(), false);
    } finally {
      if (prevWindow === undefined) {
        delete globalAny.window;
      } else {
        globalAny.window = prevWindow;
      }
    }
  });

  it("forwards Bearer token, normalized Accept-Language, and safe X-Request-Id", async () => {
    const captured: {
      url: string;
      headers: Headers;
      cache?: RequestCache;
      redirect?: RequestRedirect;
    } = {
      url: "",
      headers: new Headers(),
    };

    const fakeFetch: typeof fetch = async (input, init) => {
      captured.url = String(input);
      captured.headers = new Headers(init?.headers);
      captured.cache = init?.cache;
      captured.redirect = init?.redirect;

      return new Response(
        JSON.stringify({
          success: true,
          data: { serverNow: "2026-12-17T15:00:00.000000Z" },
          meta: { requestId: captured.headers.get("x-request-id") },
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json",
            "x-request-id": captured.headers.get("x-request-id") ?? "",
          },
        },
      );
    };

    const result = await laravelFetch<{ serverNow: string }>("/api/v1/time", {
      baseUrlOverride: "http://127.0.0.1:8000",
      bearerToken: "sanctum-http-only-session-token",
      locale: "en-US,en;q=0.9",
      requestId: "dlk-valid-corr-001",
      fetchImpl: fakeFetch,
    });

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(captured.url, "http://127.0.0.1:8000/api/v1/time");
    assert.equal(captured.cache, "no-store");
    assert.equal(captured.redirect, "error");
    assert.equal(
      captured.headers.get("authorization"),
      "Bearer sanctum-http-only-session-token",
    );
    assert.equal(captured.headers.get("accept-language"), "en");
    assert.equal(captured.headers.get("x-request-id"), "dlk-valid-corr-001");
    assert.equal(result.data.serverNow, "2026-12-17T15:00:00.000000Z");
  });

  it("maps 422 validation codes, localized fieldErrors, 429 Retry-After, and strips technical leaks", async () => {
    const fakeValidationFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "SQLSTATE[23505]: postgres duplicate key violates constraint",
            fieldErrors: {
              email: ["البريد الإلكتروني غير صالح.", "postgres SQLSTATE leak"],
              password: ["كلمة المرور قصيرة جدًا."],
            },
          },
        }),
        {
          status: 422,
          headers: {
            "content-type": "application/json",
            "x-request-id": "dlk-val-12345678",
          },
        },
      );

    const validationRes = await laravelFetch("/api/v1/auth/login", {
      method: "POST",
      body: { email: "bad" },
      baseUrlOverride: "http://127.0.0.1:8000",
      locale: "ar",
      fetchImpl: fakeValidationFetch,
    });

    assert.equal(validationRes.ok, false);
    if (validationRes.ok) return;
    assert.equal(validationRes.status, 422);
    assert.equal(validationRes.error.code, "VALIDATION_ERROR");
    assert.ok(!validationRes.error.message.toLowerCase().includes("sqlstate"));
    assert.ok(validationRes.error.message.includes("البيانات"));
    assert.deepEqual(validationRes.error.fieldErrors, {
      email: ["البريد الإلكتروني غير صالح.", "قيمة غير صالحة."],
      password: ["كلمة المرور قصيرة جدًا."],
    });

    const fakeRateLimitFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: { code: "RATE_LIMITED", message: "Too many requests." },
        }),
        {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "45",
          },
        },
      );

    const rlRes = await laravelFetch("/api/v1/search", {
      baseUrlOverride: "http://127.0.0.1:8000",
      locale: "en",
      fetchImpl: fakeRateLimitFetch,
    });

    assert.equal(rlRes.ok, false);
    if (rlRes.ok) return;
    assert.equal(rlRes.status, 429);
    assert.equal(rlRes.error.code, "RATE_LIMITED");
    assert.equal(rlRes.error.retryAfterSeconds, 45);
  });

  it("enforces per-request timeout, payload byte limits, relative-path SSRF guard, and explicit unconfigured failure", async () => {
    await withEnv({ DALILAK_API_BASE_URL: undefined }, async () => {
      const unconfigured = await laravelFetch("/api/v1/time", { locale: "en" });
      assert.equal(unconfigured.ok, false);
      if (unconfigured.ok) return;
      assert.equal(unconfigured.status, 503);
      assert.equal(unconfigured.error.code, "LARAVEL_API_NOT_CONFIGURED");
    });

    await assert.rejects(
      () => laravelFetch("//evil.example/steal", { baseUrlOverride: "http://127.0.0.1:8000" }),
      /Invalid Laravel API path/,
    );

    const tooLarge = await laravelFetch("/api/v1/test", {
      method: "POST",
      baseUrlOverride: "http://127.0.0.1:8000",
      maxBodyBytes: 64,
      body: { data: "x".repeat(200) },
      locale: "en",
    });
    assert.equal(tooLarge.ok, false);
    if (!tooLarge.ok) {
      assert.equal(tooLarge.status, 413);
      assert.equal(tooLarge.error.code, "PAYLOAD_TOO_LARGE");
    }

    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("The operation was aborted due to timeout");
          err.name = "TimeoutError";
          reject(err);
        });
      });

    const timedOut = await laravelFetch("/api/v1/time", {
      baseUrlOverride: "http://127.0.0.1:8000",
      timeoutMs: 500,
      locale: "en",
      fetchImpl: slowFetch,
    });
    assert.equal(timedOut.ok, false);
    if (!timedOut.ok) {
      assert.equal(timedOut.status, 504);
      assert.equal(timedOut.error.code, "TIMEOUT");
    }
  });

  it("sanitizes unsafe correlation IDs and builds private no-store headers", () => {
    assert.equal(resolveSafeRequestId("dlk-safe_123.abc"), "dlk-safe_123.abc");
    const replaced = resolveSafeRequestId("bad\r\nid <script>");
    assert.match(replaced, /^dlk-[0-9a-f-]{36}$/);

    assert.equal(resolvePreferredLocale("en-GB,en;q=0.9"), "en");
    assert.equal(resolvePreferredLocale("ar-YE,ar;q=0.9"), "ar");
    assert.equal(resolvePreferredLocale(null), "ar");

    const headers = buildPrivateNoStoreHeaders("dlk-safe_123.abc");
    assert.equal(headers["Cache-Control"], "no-store, max-age=0");
    assert.equal(headers["X-Request-Id"], "dlk-safe_123.abc");
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
  });
});

describe("T-SYS-01: /api/time local default & explicit Laravel adapter flag", () => {
  it("preserves default local UTC clock shape and no-store header when flag is disabled", async () => {
    await withEnv(
      {
        DALILAK_LARAVEL_TIME_ADAPTER_ENABLED: undefined,
        DALILAK_API_BASE_URL: undefined,
      },
      async () => {
        const res = await getTimeRoute(
          new NextRequest("http://localhost:3000/api/time"),
        );
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "no-store, max-age=0");
        const body = (await res.json()) as { serverNow?: string };
        assert.equal(typeof body.serverNow, "string");
        assert.ok(body.serverNow?.endsWith("Z"));
        assert.deepEqual(Object.keys(body), ["serverNow"]);
      },
    );
  });

  it("proxies Laravel /api/v1/time cleanly when explicit flag is enabled and fails explicitly (no silent fallback) on outage", async () => {
    const fixedTime = "2026-12-17T16:30:00.123456Z";
    const server = http.createServer((req, res) => {
      if (req.url === "/api/v1/time" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store, max-age=0",
          "x-request-id": String(req.headers["x-request-id"] ?? "dlk-stub-123456"),
        });
        res.end(
          JSON.stringify({
            success: true,
            data: { serverNow: fixedTime },
            meta: { requestId: String(req.headers["x-request-id"] ?? "dlk-stub-123456") },
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: false, error: { code: "NOT_FOUND", message: "Not found" } }));
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const port = address.port;

    try {
      await withEnv(
        {
          DALILAK_LARAVEL_TIME_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: `http://127.0.0.1:${port}`,
        },
        async () => {
          const okRes = await getTimeRoute(
            new NextRequest("http://localhost:3000/api/time", {
              headers: { "x-request-id": "dlk-time-adapter-01" },
            }),
          );
          assert.equal(okRes.status, 200);
          assert.equal(okRes.headers.get("cache-control"), "no-store, max-age=0");
          assert.equal(okRes.headers.get("x-request-id"), "dlk-time-adapter-01");
          const okBody = (await okRes.json()) as Record<string, unknown>;
          assert.deepEqual(okBody, { serverNow: fixedTime });
        },
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // With server closed (unreachable) and flag enabled -> MUST return 503 with no-store (NO silent fallback)
    await withEnv(
      {
        DALILAK_LARAVEL_TIME_ADAPTER_ENABLED: "true",
        DALILAK_API_BASE_URL: `http://127.0.0.1:${port}`,
      },
      async () => {
        const failRes = await getTimeRoute(
          new NextRequest("http://localhost:3000/api/time", {
            headers: { "accept-language": "en" },
          }),
        );
        assert.equal(failRes.status, 503);
        assert.equal(failRes.headers.get("cache-control"), "no-store, max-age=0");
        const failBody = (await failRes.json()) as {
          error?: { code?: string; message?: string };
          serverNow?: unknown;
        };
        assert.equal(failBody.serverNow, undefined);
        assert.equal(failBody.error?.code, "UPSTREAM_UNAVAILABLE");
      },
    );
  });
});

describe("T-SEC-03 & T-SEC-04: Same-Origin CSRF guard, security headers & per-request CSP nonce", () => {
  it("rejects cross-site, foreign Origin, non-JSON Content-Type, and oversized mutation requests", () => {
    const nonJson = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    });
    assert.deepEqual(verifySameOriginJsonApiRequest(nonJson), {
      allowed: false,
      reason: "invalid_content_type",
    });
    assert.equal(enforceBffMutationGuard(nonJson).status, 415);

    const crossSite = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "cross-site",
      },
      body: "{}",
    });
    assert.deepEqual(verifySameOriginJsonApiRequest(crossSite), {
      allowed: false,
      reason: "cross_origin_forbidden",
    });
    assert.equal(enforceBffMutationGuard(crossSite).status, 403);

    const foreignOrigin = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: "{}",
    });
    assert.equal(enforceBffMutationGuard(foreignOrigin).status, 403);

    const oversized = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "content-length": "2097152",
      },
    });
    assert.equal(enforceBffMutationGuard(oversized, { maxBytes: 1024 }).status, 413);

    const validSameOrigin = new Request("http://localhost:3000/api/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "sec-fetch-site": "same-origin",
        "content-length": "32",
      },
    });
    assert.deepEqual(enforceBffMutationGuard(validSameOrigin), { allowed: true });
  });

  it("preserves baseline security headers in next.config.ts and per-request CSP nonce in middleware.ts", () => {
    const nextConfigSource = fs.readFileSync(
      path.join(process.cwd(), "next.config.ts"),
      "utf8",
    );
    assert.ok(nextConfigSource.includes('"X-Content-Type-Options", value: "nosniff"'));
    assert.ok(nextConfigSource.includes('"X-Frame-Options", value: "SAMEORIGIN"'));
    assert.ok(nextConfigSource.includes('"Strict-Transport-Security"'));
    assert.ok(nextConfigSource.includes('"Permissions-Policy"'));
    assert.ok(nextConfigSource.includes('"Referrer-Policy"'));

    const middlewareSource = fs.readFileSync(
      path.join(process.cwd(), "src/middleware.ts"),
      "utf8",
    );
    assert.ok(middlewareSource.includes("crypto.getRandomValues"));
    assert.ok(middlewareSource.includes("`nonce-${nonce}`") || middlewareSource.includes("`'nonce-${nonce}'`"));
    assert.ok(middlewareSource.includes("'strict-dynamic'"));
    assert.ok(middlewareSource.includes("x-middleware-request-x-nonce"));
  });
});

describe("T-SEC-05: Next.js Sentry dormancy & privacy beforeSend scrubbing", () => {
  it("stays dormant when Sentry DSN is unset or placeholder", async () => {
    await withEnv(
      {
        NEXT_PUBLIC_SENTRY_DSN: "your-sentry-dsn-here",
        SENTRY_DSN: "",
      },
      () => {
        assert.equal(resolvePublicSentryDsn(), null);
        assert.equal(resolveServerSentryDsn(), null);
      },
    );
  });

  it("scrubs Authorization, cookies, OTPs, signed URLs, AI keys, and identity document paths", () => {
    const scrubbed = scrubSentryEvent({
      message:
        "Error Bearer tok_abc123456 otp=9042 sk-or-v1-secretkeyvalue1234567890 path provider-identity-documents/u1/front.jpg",
      exception: {
        values: [
          {
            type: "Error",
            value:
              "Failed preview /api/v1/admin/identity/submissions/sub-1/documents/doc-2?signature=sig999",
          },
        ],
      },
      user: { id: "anon-1", email: "user@example.com", ip_address: "198.51.100.5" },
      request: {
        url: "https://dalilak.test/auth/verify?otp=9042&token=secret999",
        cookies: { dalilak_session: "raw-cookie-val" },
        query_string: "otp=9042",
        data: { password: "SecretPassword!" },
        headers: {
          Authorization: "Bearer super-secret-jwt",
          Cookie: "dalilak_session=raw-cookie-val",
          "X-Internal-Token": "internal-probe-secret",
          "Accept-Language": "ar",
        },
      },
      extra: {
        otp: "9042",
        signed_url: "https://storage.example/signed?token=abc",
        identity_document_path: "provider-identity-documents/u1/back.jpg",
        ai_api_key: "sk-or-v1-anothersecretkey123456",
        safeField: "ok",
      },
    });

    assert.ok(scrubbed !== null);
    const serialized = JSON.stringify(scrubbed);
    for (const forbidden of [
      "tok_abc123456",
      "9042",
      "sk-or-v1-secretkeyvalue1234567890",
      "provider-identity-documents/u1/front.jpg",
      "sub-1/documents/doc-2",
      "sig999",
      "user@example.com",
      "198.51.100.5",
      "raw-cookie-val",
      "SecretPassword!",
      "super-secret-jwt",
      "internal-probe-secret",
      "sk-or-v1-anothersecretkey123456",
    ]) {
      assert.equal(
        serialized.includes(forbidden),
        false,
        `Leaked sensitive text: ${forbidden}`,
      );
    }

    assert.equal(
      scrubSensitiveText("Cookie: dalilak_session=abc123; otp=5512").includes("abc123"),
      false,
    );
    assert.equal(
      scrubSensitiveText("Cookie: dalilak_session=abc123; otp=5512").includes("5512"),
      false,
    );
  });
});

describe("R01 OpenAPI contract & function inventory structural checks", () => {
  it("validates backend/openapi/openapi.yaml contains unique operationIds and required R01 endpoints", () => {
    const yaml = fs.readFileSync(
      path.join(process.cwd(), "backend/openapi/openapi.yaml"),
      "utf8",
    );
    assert.ok(yaml.includes("openapi: 3.1.0"));

    const operationIds = Array.from(yaml.matchAll(/operationId:\s*([A-Za-z0-9_]+)/g)).map(
      (m) => m[1],
    );
    assert.ok(operationIds.length >= 5);
    assert.equal(
      new Set(operationIds).size,
      operationIds.length,
      "OpenAPI operationId values must be unique",
    );
    for (const requiredOp of [
      "systemHealthLive",
      "systemHealthReady",
      "systemServerTime",
      "catalogListCategories",
      "catalogListLocations",
    ]) {
      assert.ok(operationIds.includes(requiredOp), `Missing operationId ${requiredOp}`);
    }
  });
});
