import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { NextRequest, NextResponse } from "next/server";

import { GET as getAuthCallback } from "@/app/[locale]/(auth)/auth/callback/route";
import { isAuthBackendConfigured, isLaravelAuthAdapterEnabled } from "@/lib/env";
import { buildAuthCookieOptions, DALILAK_RECOVERY_COOKIE, DALILAK_SESSION_COOKIE } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { validateLaravelMiddlewareSession } from "@/lib/laravel/middleware-session";
import {
  sanitizeRedirectPath,
  updateSessionAndEnforceAuth,
} from "@/lib/supabase/middleware";
import { handleAdminProxy } from "@/proxy";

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

async function startStubServer(
  handler: http.RequestListener,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe("R02 Feature Flag Defaults & Auth Config Parity", () => {
  it("keeps DALILAK_AUTH_ADAPTER_ENABLED=false by default and detects Laravel auth backend when enabled", async () => {
    await withEnv(
      {
        DALILAK_AUTH_ADAPTER_ENABLED: undefined,
        DALILAK_API_BASE_URL: "http://127.0.0.1:8000",
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      },
      () => {
        assert.equal(isLaravelAuthAdapterEnabled(), false);
        assert.equal(isAuthBackendConfigured(), false);
      },
    );

    await withEnv(
      {
        DALILAK_AUTH_ADAPTER_ENABLED: "true",
        DALILAK_API_BASE_URL: "http://127.0.0.1:8000",
        NEXT_PUBLIC_SUPABASE_URL: undefined,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
      },
      () => {
        assert.equal(isLaravelAuthAdapterEnabled(), true);
        assert.equal(isAuthBackendConfigured(), true);
      },
    );
  });

  it("sets strict HttpOnly and SameSite=lax defaults on auth cookies", () => {
    const opts = buildAuthCookieOptions(900);
    assert.equal(opts.httpOnly, true);
    assert.equal(opts.sameSite, "lax");
    assert.equal(opts.path, "/");
    assert.equal(opts.maxAge, 900);
  });
});

describe("T-SEC-06: Open Redirect & Guest-Only Loop Sanitization", () => {
  it("rejects external URLs, protocol-relative URLs, backslashes, control chars, and auth loop targets", () => {
    const attacks = [
      "https://evil.example/phish",
      "http://evil.example",
      "//evil.example/steal",
      "/\\evil.example",
      "/profile\r\nSet-Cookie: a=b",
      "/ar/login",
      "/en/register?next=/profile",
      "/ar/forgot-password",
    ];
    for (const attack of attacks) {
      assert.equal(
        sanitizeRedirectPath(attack, "/customer"),
        "/customer",
        `Expected ${JSON.stringify(attack)} to fall back to /customer`,
      );
    }

    assert.equal(
      sanitizeRedirectPath("/ar/customer/requests/new?serviceId=abc", "/customer"),
      "/customer/requests/new?serviceId=abc",
    );
    assert.equal(
      sanitizeRedirectPath("/profile/edit", "/customer"),
      "/profile/edit",
    );
  });
});

describe("T-AUTH-10: Unified Server Sign-Out Across All 4 Navigation Shells (Zero Browser Supabase SDK)", () => {
  const navShells = [
    "src/components/layouts/dashboard-sidebar.tsx",
    "src/components/navigation/mobile-navigation-drawer.tsx",
    "src/components/navigation/user-menu.tsx",
    "src/features/admin/components/admin-sidebar.tsx",
  ];

  it("replaces browser Supabase signOut with serverSignOutAction in every shell", () => {
    for (const relPath of navShells) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), "utf8");
      assert.ok(
        source.includes("serverSignOutAction"),
        `${relPath} must call serverSignOutAction`,
      );
      assert.ok(
        !source.includes("@/lib/supabase/browser"),
        `${relPath} must NOT import @/lib/supabase/browser`,
      );
      assert.ok(
        !source.includes("createSupabaseBrowserClient"),
        `${relPath} must NOT invoke createSupabaseBrowserClient`,
      );
    }
  });
});

describe("T-SEC-08 & T-SEC-09: Edge Middleware & Admin Proxy in Laravel Auth Mode", () => {
  it("makes zero backend calls for cookie-less guests and redirects protected routes with next & reason", async () => {
    let backendCalls = 0;
    const stub = await startStubServer((_req, res) => {
      backendCalls += 1;
      res.writeHead(500);
      res.end();
    });

    try {
      await withEnv(
        {
          DALILAK_AUTH_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          const guestProfileReq = new NextRequest("http://localhost:3000/ar/profile");
          const result = await updateSessionAndEnforceAuth(
            guestProfileReq,
            NextResponse.next(),
          );
          assert.equal(backendCalls, 0);
          assert.equal(result.sessionChecked, true);
          assert.equal(result.user, null);
          assert.equal(
            result.response.headers.get("location"),
            "http://localhost:3000/ar/login?next=%2Fprofile&reason=auth_required",
          );

          const guestAdminReq = new NextRequest("http://localhost:3000/ar/admin/dashboard");
          const adminResult = await updateSessionAndEnforceAuth(
            guestAdminReq,
            NextResponse.next(),
          );
          assert.equal(backendCalls, 0);
          assert.equal(
            adminResult.response.headers.get("location"),
            "http://localhost:3000/ar/login?next=%2Fadmin%2Fdashboard&reason=admin_access",
          );
        },
      );
    } finally {
      await stub.close();
    }
  });

  it("enforces fail-closed account deactivation lockout and clears dalilak_session cookie", async () => {
    const stub = await startStubServer((req, res) => {
      assert.equal(req.url, "/api/v1/auth/session");
      assert.equal(req.headers.authorization, "Bearer suspended-token");
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: false,
          error: {
            code: "ACCOUNT_DEACTIVATED",
            message: "Account suspended",
          },
          meta: { requestId: "dlk-test-1234" },
        }),
      );
    });

    try {
      await withEnv(
        {
          DALILAK_AUTH_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          const req = new NextRequest("http://localhost:3000/ar/profile", {
            headers: { cookie: `${DALILAK_SESSION_COOKIE}=suspended-token` },
          });
          const result = await updateSessionAndEnforceAuth(req, NextResponse.next());
          assert.equal(
            result.response.headers.get("location"),
            "http://localhost:3000/ar/login?error=account_deactivated",
          );
          const clearedCookie = result.response.cookies.get(DALILAK_SESSION_COOKIE);
          assert.ok(clearedCookie, "Suspended redirect must clear dalilak_session cookie");
          assert.equal(clearedCookie.value, "");
          assert.equal(clearedCookie.maxAge, 0);
        },
      );
    } finally {
      await stub.close();
    }
  });

  it("denies /admin/* when explicit admin_roles row is inactive even if profiles.role=admin (T-SEC-08)", async () => {
    const stub = await startStubServer((req, res) => {
      const auth = req.headers.authorization;
      res.writeHead(200, { "Content-Type": "application/json" });

      if (auth === "Bearer deactivated-admin-token") {
        res.end(
          JSON.stringify({
            success: true,
            data: {
              userId: "11111111-1111-4111-8111-111111111111",
              email: "revoked-admin@example.invalid",
              isAccountActive: true,
              profile: {
                role: "admin",
                is_active: true,
                account_status: "active",
                full_name: "Revoked Admin",
                preferred_locale: "ar",
              },
              adminRoles: [{ id: "role-1", role: "admin", is_active: false }],
            },
          }),
        );
        return;
      }

      res.end(
        JSON.stringify({
          success: true,
          data: {
            userId: "22222222-2222-4222-8222-222222222222",
            email: "active-support@example.invalid",
            isAccountActive: true,
            profile: {
              role: "user",
              is_active: true,
              account_status: "active",
              full_name: "Support Admin",
              preferred_locale: "ar",
            },
            adminRoles: [{ id: "role-2", role: "support_admin", is_active: true }],
          },
        }),
      );
    });

    try {
      await withEnv(
        {
          DALILAK_AUTH_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          // 1. Deactivated explicit admin_roles row -> DENIED even with legacy profiles.role === "admin"
          const deniedReq = new NextRequest("http://localhost:3000/ar/admin/dashboard", {
            headers: {
              cookie: `${DALILAK_SESSION_COOKIE}=deactivated-admin-token`,
            },
          });
          const sessionRes = await updateSessionAndEnforceAuth(
            deniedReq,
            NextResponse.next(),
          );
          const proxyRes = await handleAdminProxy(
            deniedReq,
            sessionRes.response,
            sessionRes,
          );
          assert.equal(
            proxyRes.headers.get("location"),
            "http://localhost:3000/ar/customer/dashboard?error=admin_access_denied",
          );

          // 2. Active explicit admin_roles row -> ALLOWED
          const allowedReq = new NextRequest("http://localhost:3000/ar/admin/dashboard", {
            headers: {
              cookie: `${DALILAK_SESSION_COOKIE}=active-support-token`,
            },
          });
          const allowedSession = await updateSessionAndEnforceAuth(
            allowedReq,
            NextResponse.next(),
          );
          const allowedProxy = await handleAdminProxy(
            allowedReq,
            allowedSession.response,
            allowedSession,
          );
          assert.equal(allowedProxy.headers.get("location"), null);
        },
      );
    } finally {
      await stub.close();
    }
  });

  it("ignores recovery-only cookie during standard middleware session checks", async () => {
    let calls = 0;
    const req = new NextRequest("http://localhost:3000/ar/profile", {
      headers: { cookie: `${DALILAK_RECOVERY_COOKIE}=recovery-only-token` },
    });
    const outcome = await validateLaravelMiddlewareSession(
      req,
      NextResponse.next(),
      "ar",
      async () => {
        calls += 1;
        return new Response("{}", { status: 500 });
      },
    );
    assert.equal(calls, 0);
    assert.equal(outcome.user, null);
  });
});

describe("T-AUTH-11: Auth Callback Parity & SEC-08 Trusted Origin Enforcement", () => {
  it("ignores forged Host headers in production, sets HttpOnly session cookie, and rejects suspended users", async () => {
    const stub = await startStubServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk.toString();
      });
      req.on("end", () => {
        const parsed = JSON.parse(raw) as { token?: string; type?: string };
        res.writeHead(
          parsed.token === "suspended-callback-token" ? 403 : 200,
          { "Content-Type": "application/json" },
        );

        if (parsed.token === "suspended-callback-token") {
          res.end(
            JSON.stringify({
              success: false,
              error: {
                code: "ACCOUNT_DEACTIVATED",
                message: "Account suspended",
              },
              meta: { requestId: "dlk-cb-susp" },
            }),
          );
          return;
        }

        if (parsed.type === "recovery") {
          res.end(
            JSON.stringify({
              success: true,
              data: {
                mode: "recovery",
                recoveryToken: "scoped-recovery-token-123",
                expiresAt: new Date(Date.now() + 900_000).toISOString(),
              },
              meta: { requestId: "dlk-cb-rec" },
            }),
          );
          return;
        }

        res.end(
          JSON.stringify({
            success: true,
            data: {
              mode: "magiclink",
              token: "fresh-session-token-456",
              expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            },
            meta: { requestId: "dlk-cb-ok" },
          }),
        );
      });
    });

    try {
      await withEnv(
        {
          NODE_ENV: "production",
          NEXT_PUBLIC_SITE_URL: "https://dalilak.example",
          DALILAK_AUTH_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
        },
        async () => {
          // 1. Magiclink callback with forged host -> redirects strictly to NEXT_PUBLIC_SITE_URL origin
          const reqOk = new NextRequest(
            "https://evil-forged.example/ar/auth/callback?token_hash=valid-callback-token-123456&type=magiclink&next=%2Fprofile",
          );
          const resOk = await getAuthCallback(reqOk, {
            params: Promise.resolve({ locale: "ar" }),
          });
          assert.equal(
            resOk.headers.get("location"),
            "https://dalilak.example/ar/profile",
          );
          const sessionCookie = resOk.cookies.get(DALILAK_SESSION_COOKIE);
          assert.equal(sessionCookie?.value, "fresh-session-token-456");
          assert.equal(sessionCookie?.httpOnly, true);

          // 2. Recovery callback -> sets ONLY dalilak_recovery_session and redirects to /reset-password
          const reqRec = new NextRequest(
            "https://evil-forged.example/ar/auth/callback?token_hash=valid-recovery-token-123456&type=recovery",
          );
          const resRec = await getAuthCallback(reqRec, {
            params: Promise.resolve({ locale: "ar" }),
          });
          assert.equal(
            resRec.headers.get("location"),
            "https://dalilak.example/ar/reset-password",
          );
          assert.equal(
            resRec.cookies.get(DALILAK_RECOVERY_COOKIE)?.value,
            "scoped-recovery-token-123",
          );
          assert.equal(resRec.cookies.get(DALILAK_SESSION_COOKIE)?.value, "");

          // 3. Suspended callback -> redirects to ?error=account_deactivated
          const reqSusp = new NextRequest(
            "https://evil-forged.example/ar/auth/callback?token_hash=suspended-callback-token&type=magiclink",
          );
          const resSusp = await getAuthCallback(reqSusp, {
            params: Promise.resolve({ locale: "ar" }),
          });
          assert.equal(
            resSusp.headers.get("location"),
            "https://dalilak.example/ar/login?error=account_deactivated",
          );
        },
      );
    } finally {
      await stub.close();
    }
  });
});

describe("T-SYS-03 & OpenAPI Parity: Multipart FormData Forwarding and R02 Operations", () => {
  it("forwards FormData without overriding Content-Type to application/json", async () => {
    let observedContentType = "";
    const stub = await startStubServer((req, res) => {
      observedContentType = String(req.headers["content-type"] ?? "");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          success: true,
          data: { avatarUrl: "http://127.0.0.1:8000/storage/avatars/u/a.png" },
          meta: { requestId: "dlk-upload-1234" },
        }),
      );
    });

    try {
      const form = new FormData();
      form.append("avatar", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), "a.png");

      const result = await laravelFetch<{ avatarUrl: string }>("/api/v1/me/avatar", {
        method: "POST",
        baseUrlOverride: stub.baseUrl,
        bearerToken: "test-token",
        body: form,
      });

      assert.equal(result.ok, true);
      assert.ok(
        observedContentType.startsWith("multipart/form-data"),
        `Expected multipart/form-data Content-Type, got ${observedContentType}`,
      );
    } finally {
      await stub.close();
    }
  });

  it("documents all 14 R02 endpoints in backend/openapi/openapi.yaml", () => {
    const spec = fs.readFileSync(
      path.join(process.cwd(), "backend/openapi/openapi.yaml"),
      "utf8",
    );
    const expectedPaths = [
      "/api/v1/auth/session:",
      "/api/v1/auth/login:",
      "/api/v1/auth/register:",
      "/api/v1/auth/otp/resend:",
      "/api/v1/auth/otp/verify:",
      "/api/v1/auth/forgot-password:",
      "/api/v1/auth/reset-password:",
      "/api/v1/auth/change-password:",
      "/api/v1/auth/logout:",
      "/api/v1/auth/callback/exchange:",
      "/api/v1/me/profile:",
      "/api/v1/me/avatar:",
    ];
    for (const p of expectedPaths) {
      assert.ok(spec.includes(p), `OpenAPI spec missing R02 path ${p}`);
    }
  });
});
