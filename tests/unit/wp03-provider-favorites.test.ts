import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  FAVORITES_DEFAULT_PAGE_SIZE,
  FAVORITES_MAX_BATCH_IDS,
  FAVORITES_MAX_PAGE_SIZE,
  FAVORITES_MAX_PER_USER,
  FAVORITES_RATE_LIMITS,
} from "../../src/features/favorites/constants";
import {
  batchFavoriteProviderIdsSchema,
  buildFavoriteLoginRedirectHref,
  normalizeBatchProviderIds,
  providerFavoriteMutationSchema,
  reconcileFavoriteItems,
  userFavoritesPageParamsSchema,
} from "../../src/features/favorites/schemas";
import type { PublicProviderProfileViewModel } from "../../src/features/providers/types";
import { ROUTES } from "../../src/lib/constants";
import { resolveAuthRedirectReason } from "../../src/lib/supabase/middleware";

const REPO_ROOT = process.cwd();
const MIGRATION_051_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261203000051_wp03_provider_favorites.sql",
);
const FAVORITES_ACTIONS_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "favorites",
  "actions.ts",
);
const FAVORITES_QUERIES_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "favorites",
  "queries.ts",
);
const FAVORITE_BUTTON_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "favorites",
  "components",
  "provider-favorite-button.tsx",
);
const SERVICE_CARD_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "services",
  "components",
  "service-card.tsx",
);
const AR_MESSAGES_PATH = path.join(REPO_ROOT, "messages", "ar.json");
const EN_MESSAGES_PATH = path.join(REPO_ROOT, "messages", "en.json");

function flattenKeys(
  obj: Record<string, unknown>,
  prefix = "",
): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

function makeMockProvider(
  overrides: Partial<PublicProviderProfileViewModel> = {},
): PublicProviderProfileViewModel {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    slug: "ali-architect",
    displayName: "م. علي الحداد",
    avatarUrl: null,
    headlineAr: "مهندس معماري",
    headlineEn: "Architect",
    bioAr: null,
    bioEn: null,
    primaryCategory: {
      id: "cat-1",
      slug: "engineering",
      nameAr: "الهندسة",
      nameEn: "Engineering",
    },
    primarySpecialization: "تصميم معماري",
    skills: ["AutoCAD"],
    yearsOfExperience: 6,
    experienceSummary: null,
    city: "صنعاء",
    area: "حدة",
    deliveryPreference: "both",
    verificationStatus: "verified",
    verifiedAt: null,
    isAvailable: true,
    isPublished: true,
    isOwnerPreview: false,
    createdAt: "2026-11-01T10:00:00.000Z",
    qualifications: [],
    services: [],
    portfolioItems: [],
    reviews: [],
    rating: 4.8,
    reviewCount: 12,
    ...overrides,
  };
}

describe("WP-03 Provider Favorites — Validation, Batching & Constants", () => {
  const validId1 = "11111111-1111-4111-8111-111111111111";
  const validId2 = "22222222-2222-4222-8222-222222222222";

  it("enforces bounded pagination, batch limits, and rate limits", () => {
    assert.equal(FAVORITES_DEFAULT_PAGE_SIZE, 12);
    assert.equal(FAVORITES_MAX_PAGE_SIZE, 24);
    assert.equal(FAVORITES_MAX_BATCH_IDS, 60);
    assert.equal(FAVORITES_MAX_PER_USER, 500);
    assert.ok(FAVORITES_RATE_LIMITS.userBurst.limit <= 20);
    assert.ok(FAVORITES_RATE_LIMITS.userPerMinute.limit <= 60);
    assert.equal(ROUTES.customer.favorites, "/customer/favorites");
  });

  it("validates UUIDs strictly for single and batched favorite operations", () => {
    assert.equal(
      providerFavoriteMutationSchema.safeParse({ providerId: validId1 }).success,
      true,
    );
    assert.equal(
      providerFavoriteMutationSchema.safeParse({ providerId: "not-a-uuid" }).success,
      false,
    );
    assert.equal(
      batchFavoriteProviderIdsSchema.safeParse([validId1, validId2]).success,
      true,
    );
    assert.equal(
      userFavoritesPageParamsSchema.safeParse({ page: 2, pageSize: 12 }).success,
      true,
    );
    assert.equal(
      userFavoritesPageParamsSchema.safeParse({ page: 1, pageSize: 200 }).success,
      false,
    );
  });

  it("deduplicates, filters invalid UUIDs, and caps batched provider IDs to prevent N+1 abuse", () => {
    const oversized = Array.from({ length: 80 }, (_, i) => {
      const suffix = String(i + 1).padStart(12, "0");
      return `11111111-1111-4111-8111-${suffix}`;
    });
    const result = normalizeBatchProviderIds([
      validId1,
      validId1,
      "malicious-id",
      "",
      ...oversized,
    ]);
    assert.equal(result.length, FAVORITES_MAX_BATCH_IDS);
    assert.equal(new Set(result).size, result.length);
    assert.equal(result.includes("malicious-id"), false);
  });
});

describe("WP-03 Guest Login Redirect & Open-Redirect Protection", () => {
  it("preserves safe internal paths with query parameters and attaches favorite_provider reason", () => {
    const href = buildFavoriteLoginRedirectHref("/ar/search?q=design&scope=providers");
    assert.ok(href.startsWith("/login?"));
    const url = new URL(`https://dalilak.test${href}`);
    assert.equal(url.searchParams.get("reason"), "favorite_provider");
    assert.equal(url.searchParams.get("next"), "/search?q=design&scope=providers");
    assert.equal(resolveAuthRedirectReason("/customer/favorites"), "favorite_provider");
  });

  it("blocks external, protocol-relative, backslash, and auth-loop open redirects", () => {
    const attacks = [
      "https://evil.example.com/phish",
      "//evil.example.com/phish",
      "\\evil.example.com",
      "javascript:alert(1)",
      "/ar/login?next=/evil",
    ];

    for (const attack of attacks) {
      const href = buildFavoriteLoginRedirectHref(attack);
      const url = new URL(`https://dalilak.test${href}`);
      assert.equal(url.searchParams.get("reason"), "favorite_provider");
      assert.equal(url.searchParams.get("next"), ROUTES.providers);
    }
  });
});

describe("WP-03 Unavailable Provider Handling & Privacy Preservation", () => {
  const idAvailable = "11111111-1111-4111-8111-111111111111";
  const idTemporarilyBusy = "22222222-2222-4222-8222-222222222222";
  const idUnpublished = "33333333-3333-4333-8333-333333333333";

  it("preserves order, keeps valid items when one becomes unavailable, and leaks zero private data", () => {
    const availableProvider = makeMockProvider({
      id: idAvailable,
      isAvailable: true,
      isPublished: true,
    });
    const busyProvider = makeMockProvider({
      id: idTemporarilyBusy,
      slug: "busy-dev",
      displayName: "مطور مشغول",
      isAvailable: false,
      isPublished: true,
    });

    const publicMap = new Map<string, PublicProviderProfileViewModel>([
      [idAvailable, availableProvider],
      [idTemporarilyBusy, busyProvider],
    ]);

    const items = reconcileFavoriteItems(
      [
        { provider_id: idAvailable, created_at: "2026-12-03T12:00:00.000Z" },
        { provider_id: idUnpublished, created_at: "2026-12-03T11:00:00.000Z" },
        { provider_id: idTemporarilyBusy, created_at: "2026-12-03T10:00:00.000Z" },
      ],
      publicMap,
    );

    assert.equal(items.length, 3);
    assert.equal(items[0]?.kind, "available");
    assert.equal(items[1]?.kind, "unavailable");
    assert.equal(items[2]?.kind, "available");

    // Unavailable item MUST contain ONLY kind, providerId, savedAt — zero private provider fields!
    assert.deepEqual(Object.keys(items[1] ?? {}).sort(), [
      "kind",
      "providerId",
      "savedAt",
    ]);

    // Temporarily unavailable-for-requests published provider stays distinguishable via isAvailable=false
    if (items[2]?.kind === "available") {
      assert.equal(items[2].provider.isAvailable, false);
    }
  });
});

describe("WP-03 Migration 051, RLS, Cache Isolation & Scope Security Audit", () => {
  const sql = fs.readFileSync(MIGRATION_051_PATH, "utf8");
  const actionsSrc = fs.readFileSync(FAVORITES_ACTIONS_PATH, "utf8");
  const queriesSrc = fs.readFileSync(FAVORITES_QUERIES_PATH, "utf8");
  const buttonSrc = fs.readFileSync(FAVORITE_BUTTON_PATH, "utf8");
  const serviceCardSrc = fs.readFileSync(SERVICE_CARD_PATH, "utf8");

  it("enforces composite PK, cascade FKs, chronological index, strict RLS, and zero admin/provider leakage", () => {
    assert.match(sql, /PRIMARY KEY \(user_id, provider_id\)/);
    assert.match(sql, /REFERENCES public\.profiles \(id\)\s+ON DELETE CASCADE/);
    assert.match(sql, /REFERENCES public\.provider_profiles \(id\)\s+ON DELETE CASCADE/);
    assert.match(sql, /idx_provider_favorites_user_created\s+ON public\.provider_favorites \(user_id, created_at DESC, provider_id\)/);
    assert.match(sql, /ALTER TABLE public\.provider_favorites ENABLE ROW LEVEL SECURITY;/);
    assert.match(sql, /REVOKE ALL ON TABLE public\.provider_favorites FROM PUBLIC, anon;/);
    assert.match(sql, /REVOKE UPDATE, TRUNCATE ON TABLE public\.provider_favorites FROM authenticated;/);
    assert.match(sql, /pp\.is_published = true/);
    assert.match(sql, /pp\.user_id <> \(select auth\.uid\(\)\)/);
    assert.match(sql, /app_private\.is_account_active\(pp\.user_id\)/);
    assert.match(sql, /IMMUTABLE_FAVORITE_RECORD/);

    // ZERO blanket admin read bypass & ZERO notification triggers!
    assert.doesNotMatch(sql, /is_admin\s*\(/i);
    assert.doesNotMatch(sql, /is_active_admin\s*\(/i);
    assert.doesNotMatch(sql, /has_admin_permission\s*\(/i);
    assert.doesNotMatch(sql, /INSERT INTO public\.notifications/i);
  });

  it("never uses service_role or shared unstable_cache for personal favorites and uses idempotent explicit operations", () => {
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const actionsCode = stripComments(actionsSrc);
    const queriesCode = stripComments(queriesSrc);

    assert.doesNotMatch(actionsCode, /createSupabaseAdminClient|service_role/);
    assert.doesNotMatch(queriesCode, /createSupabaseAdminClient|service_role/);
    assert.doesNotMatch(actionsCode, /unstable_cache/);
    assert.doesNotMatch(queriesCode, /unstable_cache/);

    // Explicit idempotent upsert + explicit delete (no blind toggle)
    assert.match(actionsCode, /addProviderFavoriteAction/);
    assert.match(actionsCode, /removeProviderFavoriteAction/);
    assert.match(actionsCode, /ignoreDuplicates:\s*true/);
    assert.match(actionsCode, /onConflict:\s*"user_id,provider_id"/);

    // Client button guards concurrency, clears state on account switch, and rolls back on failure
    assert.match(buttonSrc, /inFlightRef/);
    assert.match(buttonSrc, /setIsFavorited\(previousValue\)/);
    assert.match(buttonSrc, /currentUserId/);
    assert.match(buttonSrc, /if \(isOwnProfile\)/);
  });

  it("never places provider favorite heart buttons onto individual ServiceCard components", () => {
    assert.doesNotMatch(serviceCardSrc, /ProviderFavoriteButton/);
    assert.doesNotMatch(serviceCardSrc, /data-provider-favorite-button/);
  });

  it("maintains 100% Arabic & English i18n key parity for Favorites and Navigation/Dashboard/Auth keys", () => {
    const ar = JSON.parse(fs.readFileSync(AR_MESSAGES_PATH, "utf8")) as {
      Favorites: Record<string, unknown>;
      Navigation: Record<string, unknown>;
      CustomerDashboard: { quickActions: Record<string, unknown> };
      Authentication: { redirectNotice: Record<string, unknown> };
    };
    const en = JSON.parse(fs.readFileSync(EN_MESSAGES_PATH, "utf8")) as {
      Favorites: Record<string, unknown>;
      Navigation: Record<string, unknown>;
      CustomerDashboard: { quickActions: Record<string, unknown> };
      Authentication: { redirectNotice: Record<string, unknown> };
    };

    const arFavKeys = flattenKeys(ar.Favorites);
    const enFavKeys = flattenKeys(en.Favorites);
    assert.ok(arFavKeys.length >= 20);
    assert.deepEqual(arFavKeys, enFavKeys);

    assert.ok(typeof ar.Navigation.favorites === "string");
    assert.ok(typeof en.Navigation.favorites === "string");
    assert.ok(typeof ar.CustomerDashboard.quickActions.favoritesTitle === "string");
    assert.ok(typeof en.CustomerDashboard.quickActions.favoritesTitle === "string");
    assert.ok(typeof ar.Authentication.redirectNotice.favoriteProviderTitle === "string");
    assert.ok(typeof en.Authentication.redirectNotice.favoriteProviderTitle === "string");
  });
});
