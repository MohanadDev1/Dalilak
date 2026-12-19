import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import {
  getLaravelApiConfig,
  getLaravelReverbPublicConfig,
  isLaravelR06AdapterEnabled,
  isLaravelReverbConfigured,
} from "@/lib/env";
import { laravelFetch } from "@/lib/laravel/client";
import {
  validateDeliveryFileMetadata,
  verifyDeliveryFileMagicBytes,
} from "@/features/requests/delivery/file-security";

const ROOT = process.cwd();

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
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function flattenKeys(
  obj: Record<string, unknown>,
  prefix = "",
  out: string[] = [],
): string[] {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      flattenKeys(v as Record<string, unknown>, key, out);
    } else {
      out.push(key);
    }
  }
  return out;
}

describe("R06 Deliveries, Deadlines, Ephemeral Chat, Reverb, Reviews, Notifications & Dashboards BFF", () => {
  it("keeps DALILAK_R06_ADAPTER_ENABLED and Reverb strictly opt-in (false/null by default)", async () => {
    await withEnv(
      {
        DALILAK_R06_ADAPTER_ENABLED: undefined,
        NEXT_PUBLIC_REALTIME_DRIVER: undefined,
        NEXT_PUBLIC_REVERB_APP_KEY: undefined,
      },
      () => {
        assert.equal(isLaravelR06AdapterEnabled(), false);
        assert.equal(getLaravelApiConfig().r06AdapterEnabled, false);
        assert.equal(isLaravelReverbConfigured(), false);
        assert.equal(getLaravelReverbPublicConfig(), null);
      },
    );

    await withEnv(
      {
        DALILAK_R06_ADAPTER_ENABLED: "true",
        NEXT_PUBLIC_REALTIME_DRIVER: "reverb",
        NEXT_PUBLIC_REVERB_APP_KEY: "dalilak-test-key",
        NEXT_PUBLIC_REVERB_HOST: "127.0.0.1",
        NEXT_PUBLIC_REVERB_PORT: "8085",
        NEXT_PUBLIC_REVERB_SCHEME: "http",
      },
      () => {
        assert.equal(isLaravelR06AdapterEnabled(), true);
        assert.equal(isLaravelReverbConfigured(), true);
        const cfg = getLaravelReverbPublicConfig();
        assert.deepEqual(cfg, {
          appKey: "dalilak-test-key",
          host: "127.0.0.1",
          port: 8085,
          scheme: "http",
          forceTLS: false,
        });
      },
    );
  });

  it("forwards R06 endpoints cleanly through laravelFetch without silent Supabase fallback", async () => {
    const seen: Array<{ method: string; url: string; auth: string | undefined }> =
      [];

    const stub = await startStubServer((req, res) => {
      seen.push({
        method: req.method ?? "GET",
        url: req.url ?? "/",
        auth: req.headers.authorization,
      });

      res.setHeader("Content-Type", "application/json");
      if (req.url === "/api/v1/broadcasting/auth" && req.method === "POST") {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            success: true,
            auth: "key:hmacsig",
            data: { auth: "key:hmacsig" },
            meta: { requestId: "req-rt-1" },
          }),
        );
        return;
      }

      if (req.url === "/api/v1/notifications?limit=10" && req.method === "GET") {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            success: true,
            data: { notifications: [], unreadCount: 3 },
            meta: { requestId: "req-ntf-1" },
          }),
        );
        return;
      }

      if (req.url === "/api/v1/chat/unread-counts" && req.method === "POST") {
        res.statusCode = 200;
        res.end(
          JSON.stringify({
            success: true,
            data: {
              counts: { "11111111-1111-4111-8111-111111111111": 2 },
            },
            meta: { requestId: "req-cht-1" },
          }),
        );
        return;
      }

      res.statusCode = 403;
      res.end(
        JSON.stringify({
          success: false,
          error: { code: "FORBIDDEN", message: "Forbidden" },
          meta: { requestId: "req-err-1" },
        }),
      );
    });

    try {
      await withEnv(
        {
          DALILAK_API_BASE_URL: stub.baseUrl,
          DALILAK_R06_ADAPTER_ENABLED: "true",
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          const rt = await laravelFetch<{ auth: string }>(
            "/api/v1/broadcasting/auth",
            {
              method: "POST",
              bearerToken: "session-token-1",
              body: {
                socket_id: "123.456",
                channel_name:
                  "private-order-chat.11111111-1111-4111-8111-111111111111",
              },
            },
          );
          assert.equal(rt.ok, true);
          if (rt.ok) assert.equal(rt.data.auth, "key:hmacsig");

          const ntf = await laravelFetch<{
            notifications: unknown[];
            unreadCount: number;
          }>("/api/v1/notifications?limit=10", {
            method: "GET",
            bearerToken: "session-token-1",
          });
          assert.equal(ntf.ok, true);
          if (ntf.ok) assert.equal(ntf.data.unreadCount, 3);

          const unread = await laravelFetch<{ counts: Record<string, number> }>(
            "/api/v1/chat/unread-counts",
            {
              method: "POST",
              bearerToken: "session-token-1",
              body: {
                requestIds: ["11111111-1111-4111-8111-111111111111"],
              },
            },
          );
          assert.equal(unread.ok, true);
          if (unread.ok) {
            assert.equal(
              unread.data.counts["11111111-1111-4111-8111-111111111111"],
              2,
            );
          }

          // Verify 403 does not silently fall back
          const denied = await laravelFetch<unknown>(
            "/api/v1/requests/11111111-1111-4111-8111-111111111111/chat/messages",
            {
              method: "GET",
              bearerToken: "admin-token",
            },
          );
          assert.equal(denied.ok, false);
          if (!denied.ok) {
            assert.equal(denied.status, 403);
            assert.equal(denied.error.code, "FORBIDDEN");
          }
        },
      );
    } finally {
      await stub.close();
    }

    assert.equal(seen.length, 4);
    assert.equal(seen[0]?.auth, "Bearer session-token-1");
  });

  it("enforces delivery file security metadata and magic-bytes checks (`T-SEC-20`)", () => {
    const badDouble = validateDeliveryFileMetadata({
      name: "deliverable.pdf.exe",
      type: "application/pdf",
      size: 1024,
    });
    assert.equal(badDouble.valid, false);

    const validMeta = validateDeliveryFileMetadata({
      name: "report.pdf",
      type: "application/pdf",
      size: 1024,
    });
    assert.equal(validMeta.valid, true);

    const exeBytes = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
    assert.equal(
      verifyDeliveryFileMagicBytes(exeBytes, "application/pdf"),
      false,
    );

    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n%ok");
    assert.equal(
      verifyDeliveryFileMagicBytes(pdfBytes, "application/pdf"),
      true,
    );
  });

  it("wires all 7 R06 action files, /api/realtime/auth proxy, Echo client, and OpenAPI 1.0.0-r06", () => {
    const adapterFiles = [
      "src/features/requests/delivery/actions.ts",
      "src/features/requests/deadlines/actions.ts",
      "src/features/requests/chat/actions.ts",
      "src/features/reviews/actions/review-actions.ts",
      "src/features/notifications/actions/notification-actions.ts",
      "src/features/customer-dashboard/actions/dashboard-actions.ts",
      "src/features/provider-dashboard/actions/dashboard-actions.ts",
    ];

    for (const rel of adapterFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.ok(
        src.includes("isLaravelR06AdapterEnabled"),
        `Expected R06 Laravel adapter guard in ${rel}`,
      );
      assert.ok(
        src.includes("laravelFetch"),
        `Expected laravelFetch BFF transport in ${rel}`,
      );
    }

    const realtimeRoute = fs.readFileSync(
      path.join(ROOT, "src/app/api/realtime/auth/route.ts"),
      "utf8",
    );
    assert.ok(realtimeRoute.includes("/api/v1/broadcasting/auth"));
    assert.ok(realtimeRoute.includes("getLaravelSessionToken"));
    assert.ok(realtimeRoute.includes("no-store"));

    const echoClient = fs.readFileSync(
      path.join(ROOT, "src/lib/laravel/echo-client.ts"),
      "utf8",
    );
    assert.ok(echoClient.includes('broadcaster: "reverb"'));
    assert.ok(echoClient.includes("/api/realtime/auth"));

    const openapi = fs.readFileSync(
      path.join(ROOT, "backend/openapi/openapi.yaml"),
      "utf8",
    );
    assert.match(
      openapi,
      /version:\s*1\.0\.0-r(?:0[6-9]|1[01])/,
      "OpenAPI version must be >= 1.0.0-r06",
    );
    for (const expectedPath of [
      "/api/v1/customer/dashboard:",
      "/api/v1/provider/dashboard:",
      "/api/v1/requests/{id}/deliveries:",
      "/api/v1/requests/{id}/deliveries/files/{fileId}/download-url:",
      "/api/v1/requests/{id}/deliveries/request-revision:",
      "/api/v1/requests/{id}/deliveries/confirm-complete:",
      "/api/v1/requests/{id}/deadlines:",
      "/api/v1/requests/{id}/deadlines/extensions:",
      "/api/v1/requests/{id}/deadlines/extensions/{extensionId}/respond:",
      "/api/v1/requests/{id}/chat/messages:",
      "/api/v1/requests/{id}/chat/read:",
      "/api/v1/chat/unread-counts:",
      "/api/v1/broadcasting/auth:",
      "/api/v1/reviews:",
      "/api/v1/reviews/{id}:",
      "/api/v1/notifications:",
      "/api/v1/notifications/{id}/read:",
      "/api/v1/notifications/read-all:",
      "/api/v1/storage/request-deliveries/{fileId}:",
    ]) {
      assert.ok(
        openapi.includes(expectedPath),
        `Missing R06 OpenAPI path: ${expectedPath}`,
      );
    }
  });

  it("preserves exact 5,759-key Arabic and English i18n parity", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages/ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8"),
    ) as Record<string, unknown>;

    const arKeys = flattenKeys(ar).sort();
    const enKeys = flattenKeys(en).sort();
    assert.equal(arKeys.length, 5759);
    assert.equal(enKeys.length, 5759);
    assert.deepEqual(arKeys, enKeys);
  });
});
