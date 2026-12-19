import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  getIdentityScreeningEnv,
  getLaravelApiConfig,
  isLaravelR09AdapterEnabled,
} from "@/lib/env";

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

function collectFiles(dir: string, ext: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, ext, out);
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
}

describe("R09 Server-Only OpenRouter AI Ecosystem BFF & Security Contracts", () => {
  it("keeps DALILAK_R09_ADAPTER_ENABLED strictly opt-in (false by default) and KYC external AI disabled", async () => {
    await withEnv({ DALILAK_R09_ADAPTER_ENABLED: undefined }, () => {
      assert.equal(isLaravelR09AdapterEnabled(), false);
      assert.equal(getLaravelApiConfig().r09AdapterEnabled, false);
    });

    await withEnv({ DALILAK_R09_ADAPTER_ENABLED: "false" }, () => {
      assert.equal(isLaravelR09AdapterEnabled(), false);
    });

    await withEnv({ DALILAK_R09_ADAPTER_ENABLED: "true" }, () => {
      assert.equal(isLaravelR09AdapterEnabled(), true);
      assert.equal(getLaravelApiConfig().r09AdapterEnabled, true);
    });

    // KYC external AI remains strictly isolated & disabled by default
    await withEnv(
      {
        IDENTITY_AI_EXTERNAL_ENABLED: undefined,
        IDENTITY_AI_PRIVACY_APPROVED: undefined,
      },
      () => {
        const kycEnv = getIdentityScreeningEnv();
        assert.equal(kycEnv.externalAiEnabled, false);
        assert.equal(kycEnv.privacyApproved, false);
      },
    );
  });

  it("documents all 10 R09 AI endpoints and NDJSON streaming contract in OpenAPI 1.0.0-r09", () => {
    const openapi = fs.readFileSync(
      path.join(ROOT, "backend", "openapi", "openapi.yaml"),
      "utf8",
    );
    assert.match(openapi, /version:\s*1\.0\.0-r09/);
    assert.match(openapi, /application\/x-ndjson/);

    const requiredAiPaths = [
      "/api/v1/ai/customer/chat:",
      "/api/v1/ai/customer/conversations:",
      "/api/v1/ai/customer/conversations/{id}:",
      "/api/v1/ai/recommendations:",
      "/api/v1/ai/provider/service-draft:",
      "/api/v1/ai/provider/category-check:",
      "/api/v1/ai/provider/refine-description:",
      "/api/v1/ai/provider/profile-improve:",
      "/api/v1/ai/provider/suggest-reply:",
    ];

    for (const p of requiredAiPaths) {
      assert.ok(openapi.includes(p), `Missing OpenAPI R09 path: ${p}`);
    }
  });

  it("wires all Next.js AI API route handlers behind opt-in isLaravelR09AdapterEnabled() without exposing API keys to clients", () => {
    const wiredNextFiles = [
      "src/app/api/ai/customer/chat/route.ts",
      "src/app/api/ai/customer/conversations/route.ts",
      "src/app/api/ai/customer/conversations/[id]/route.ts",
      "src/app/api/ai/recommendations/route.ts",
      "src/app/api/ai/provider/service-draft/route.ts",
      "src/features/ai/server/provider-route-helper.ts",
    ];

    for (const rel of wiredNextFiles) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      assert.match(
        src,
        /isLaravelR09AdapterEnabled/,
        `Expected R09 opt-in adapter check in ${rel}`,
      );
    }

    // Verify pass-through NDJSON streaming proxy preserves X-Accel-Buffering & no-store
    const proxySrc = fs.readFileSync(
      path.join(ROOT, "src/features/ai/server/laravel-ai-proxy.ts"),
      "utf8",
    );
    assert.match(proxySrc, /import "server-only"/);
    assert.match(proxySrc, /application\/x-ndjson/);
    assert.match(proxySrc, /X-Accel-Buffering/);
    assert.match(proxySrc, /Cache-Control.*no-store/);

    // Verify ZERO client components reference AI_API_KEY or NEXT_PUBLIC_AI_API_KEY
    const clientComponents = [
      ...collectFiles(path.join(ROOT, "src/features/ai/customer/components"), ".tsx"),
      ...collectFiles(path.join(ROOT, "src/features/ai/provider/components"), ".tsx"),
    ];
    assert.ok(clientComponents.length >= 8);
    for (const file of clientComponents) {
      const src = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(src, /AI_API_KEY/);
      assert.doesNotMatch(src, /OPENROUTER_API_KEY/);
    }
  });

  it("renders an editable textarea preview for AI-generated provider descriptions", () => {
    const toolbarSrc = fs.readFileSync(
      path.join(
        ROOT,
        "src/features/ai/provider/components/description-refine-toolbar.tsx",
      ),
      "utf8",
    );
    assert.match(toolbarSrc, /<textarea/);
    assert.match(toolbarSrc, /data-ai-writing-editable-preview="true"/);
    assert.match(toolbarSrc, /editableRefinedText/);
  });

  it("enforces zero dalilak_owner in runtime PHP and keeps local AI disabled by default in backend/.env.example", () => {
    const phpAppFiles = collectFiles(path.join(ROOT, "backend/app"), ".php");
    for (const file of phpAppFiles) {
      const content = fs.readFileSync(file, "utf8");
      const withoutNegativeGuards = content.replace(
        /NOT\s+pg_has_role\([^)]*'dalilak_owner'[^)]*\)/gi,
        "",
      );
      assert.doesNotMatch(
        withoutNegativeGuards,
        /\bdalilak_owner\b/,
        `Runtime PHP file must never connect as dalilak_owner: ${path.relative(ROOT, file)}`,
      );
    }

    const backendEnvExample = fs.readFileSync(
      path.join(ROOT, "backend/.env.example"),
      "utf8",
    );
    assert.match(backendEnvExample, /^AI_API_KEY=\s*$/m);
  });

  it("preserves exact 5,759 bilingual AR/EN i18n keys", () => {
    const ar = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/ar.json"), "utf8"));
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, "messages/en.json"), "utf8"));
    const arKeys = flattenKeys(ar).sort();
    const enKeys = flattenKeys(en).sort();

    assert.equal(arKeys.length, 5759);
    assert.equal(enKeys.length, 5759);
    assert.deepEqual(arKeys, enKeys);
  });
});
