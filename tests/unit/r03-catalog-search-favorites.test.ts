import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { describe, it } from "node:test";

import { NextRequest } from "next/server";

import { GET as getQuickSearch } from "@/app/api/search/route";
import { getPublicOperationsPolicy } from "@/features/admin/settings/lib/public-operations-policy";
import {
  getActiveCategories,
  getActiveCategoryDetailBySlug,
} from "@/features/categories/queries";
import { getHomeLandingDataAction } from "@/features/home/actions/home-actions";
import { getPublishedProvidersDirectory } from "@/features/providers/queries";
import { executeMarketplaceSearch } from "@/features/search/queries";
import { getCitiesAndAreasCatalog } from "@/features/users/queries";
import { isLaravelCatalogAdapterEnabled } from "@/lib/env";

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

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

describe("R03 Feature Flag Defaults & Catalog BFF Adapters", () => {
  it("keeps DALILAK_CATALOG_ADAPTER_ENABLED=false by default so live web remains untouched", async () => {
    await withEnv(
      {
        DALILAK_CATALOG_ADAPTER_ENABLED: undefined,
        DALILAK_API_BASE_URL: "http://127.0.0.1:8000",
      },
      () => {
        assert.equal(isLaravelCatalogAdapterEnabled(), false);
      },
    );

    await withEnv(
      {
        DALILAK_CATALOG_ADAPTER_ENABLED: "true",
        DALILAK_API_BASE_URL: "http://127.0.0.1:8000",
      },
      () => {
        assert.equal(isLaravelCatalogAdapterEnabled(), true);
      },
    );
  });

  it("loads home, operations policy, categories, locations, and providers via Laravel without Supabase env", async () => {
    const stub = await startStubServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (url.pathname === "/api/v1/public/operations-policy") {
        sendJson(res, 200, {
          success: true,
          data: {
            policy: {
              maintenanceMode: false,
              maintenanceMessageAr: "",
              maintenanceMessageEn: "",
              announcementBannerEnabled: true,
              announcementBannerTone: "info",
              announcementBannerAr: "إعلان اختباري",
              announcementBannerEn: "Test announcement",
            },
          },
          meta: { requestId: "req-op-1" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/categories") {
        sendJson(res, 200, {
          success: true,
          data: {
            categories: [
              {
                id: "cat-tech-1",
                slug: "technical-services",
                name_ar: "الخدمات التقنية",
                name_en: "Technical Services",
                description_ar: "برمجة وتطوير",
                description_en: "Software & Web",
                icon_name: "code",
                sort_order: 2,
                subcategories: [
                  {
                    id: "sub-web-1",
                    category_id: "cat-tech-1",
                    slug: "website-development",
                    name_ar: "تطوير المواقع",
                    name_en: "Website Development",
                    description_ar: null,
                    description_en: null,
                    icon_name: null,
                    sort_order: 1,
                  },
                ],
              },
            ],
          },
          meta: { requestId: "req-cat-1" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/categories/technical-services") {
        sendJson(res, 200, {
          success: true,
          data: {
            category: {
              id: "cat-tech-1",
              slug: "technical-services",
              nameAr: "الخدمات التقنية",
              nameEn: "Technical Services",
              descriptionAr: "برمجة وتطوير",
              descriptionEn: "Software & Web",
              iconName: "code",
              sortOrder: 2,
              isActive: true,
              subcategories: [],
            },
            allCategories: [],
            providers: [],
            services: [],
            page: 1,
            servicesPage: 1,
            providersPage: 1,
            pageSize: 12,
            totalProviders: 0,
            totalServices: 0,
            totalPages: 1,
            servicesTotalPages: 1,
            providersTotalPages: 1,
          },
          meta: { requestId: "req-cat-detail" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/categories/software-digital") {
        sendJson(res, 404, {
          success: false,
          error: { code: "NOT_FOUND", message: "Category not found." },
          meta: { requestId: "req-cat-404" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/locations") {
        sendJson(res, 200, {
          success: true,
          data: {
            locations: [
              {
                id: "loc-sanaa",
                slug: "sanaa",
                name_ar: "صنعاء",
                name_en: "Sana'a",
                level: "city",
                parent_id: null,
              },
              {
                id: "loc-sabeen",
                slug: "al-sabeen",
                name_ar: "مديرية السبعين",
                name_en: "Al Sabeen",
                level: "district",
                parent_id: "loc-sanaa",
              },
            ],
          },
          meta: { requestId: "req-loc-1" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/home") {
        sendJson(res, 200, {
          success: true,
          data: {
            categories: [],
            searchSuggestions: [],
            featuredProviders: [
              {
                id: "00000000-0000-4003-8100-000000000001",
                userId: "00000000-0000-4003-8000-000000000001",
                slug: "r03-tariq-programmer",
                displayName: "طارق الصنعاني",
                avatarUrl: null,
                headlineAr: "مبرمج ويب",
                headlineEn: "Web Programmer",
                bioAr: null,
                bioEn: null,
                primaryCategory: null,
                primarySpecialization: "Web",
                skills: ["Laravel", "Next.js"],
                yearsOfExperience: 6,
                experienceSummary: null,
                city: "صنعاء",
                area: null,
                deliveryPreference: "both",
                verificationStatus: "verified",
                verifiedAt: null,
                isAvailable: true,
                isPublished: true,
                isOwnerPreview: false,
                createdAt: "2026-12-18T00:00:00Z",
                qualifications: [],
                services: [],
                portfolioItems: [],
                reviews: [],
                rating: null,
                reviewCount: 0,
              },
            ],
            showcaseItems: [],
          },
          meta: { requestId: "req-home-1" },
        });
        return;
      }

      if (url.pathname === "/api/v1/public/providers") {
        sendJson(res, 200, {
          success: true,
          data: {
            providers: [],
            totalCount: 0,
            page: 1,
            pageSize: 12,
            totalPages: 0,
            hasNextPage: false,
            hasPreviousPage: false,
            query: url.searchParams.get("q") ?? "",
          },
          meta: { requestId: "req-prov-1" },
        });
        return;
      }

      sendJson(res, 404, {
        success: false,
        error: { code: "NOT_FOUND", message: "Not found" },
      });
    });

    try {
      await withEnv(
        {
          DALILAK_CATALOG_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          const policy = await getPublicOperationsPolicy();
          assert.equal(policy.announcementBannerEnabled, true);
          assert.equal(policy.announcementBannerAr, "إعلان اختباري");

          const categories = await getActiveCategories();
          assert.equal(categories.length, 1);
          assert.equal(categories[0]?.slug, "technical-services");

          const catDetail = await getActiveCategoryDetailBySlug("technical-services");
          assert.ok(catDetail);
          assert.equal(catDetail.category.slug, "technical-services");

          const inactiveCat = await getActiveCategoryDetailBySlug("software-digital");
          assert.equal(inactiveCat, null);

          const cities = await getCitiesAndAreasCatalog();
          assert.equal(cities.length, 1);
          assert.equal(cities[0]?.slug, "sanaa");
          assert.equal(cities[0]?.areas.length, 1);

          const home = await getHomeLandingDataAction();
          assert.equal(home.featuredProviders.length, 1);
          assert.equal(home.featuredProviders[0]?.slug, "r03-tariq-programmer");

          const provDir = await getPublishedProvidersDirectory({
            query: "مبرمج",
            page: 1,
            pageSize: 12,
          });
          assert.equal(provDir.query, "مبرمج");
        },
      );
    } finally {
      await stub.close();
    }
  });
});

describe("R03 Search Error Honesty (T-SRCH-01 / T-SRCH-02)", () => {
  it("distinguishes valid matches, clean empty 200, 400 INVALID_QUERY, 429 RATE_LIMITED, and 503 DB failure", async () => {
    let mode: "match" | "empty" | "rate_limit" | "db_outage" = "match";

    const stub = await startStubServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/api/v1/public/categories") {
        sendJson(res, 200, {
          success: true,
          data: { categories: [] },
          meta: { requestId: "req-c" },
        });
        return;
      }

      if (url.pathname === "/api/v1/search") {
        if (mode === "rate_limit") {
          sendJson(res, 429, {
            success: false,
            error: { code: "RATE_LIMITED", message: "Too many requests" },
            meta: { requestId: "req-rl" },
          });
          return;
        }
        if (mode === "db_outage") {
          sendJson(res, 503, {
            success: false,
            error: { code: "SEARCH_FAILED", message: "DB unavailable" },
            meta: { requestId: "req-503" },
          });
          return;
        }

        const q = url.searchParams.get("q") ?? "";
        const providers =
          mode === "match"
            ? [
                {
                  id: "00000000-0000-4003-8100-000000000001",
                  userId: "00000000-0000-4003-8000-000000000001",
                  slug: "r03-tariq-programmer",
                  displayName: "طارق المبرمج",
                  avatarUrl: null,
                  headlineAr: "مبرمج ويب",
                  headlineEn: "Web Programmer",
                  primarySpecialization: "Web",
                  primaryCategory: null,
                  skills: ["Laravel"],
                  city: "صنعاء",
                  area: null,
                  deliveryPreference: "both",
                  yearsOfExperience: 6,
                  isAvailable: true,
                  isVerified: true,
                  publishedServicesCount: 1,
                  minServicePrice: 45000,
                  topServiceTitles: [],
                  relevanceScore: 95,
                  matchedReasons: ["providerName"],
                  averageRating: null,
                  reviewCount: 0,
                  trustMetrics: null,
                },
              ]
            : [];

        sendJson(res, 200, {
          success: true,
          data: {
            criteria: {
              rawQuery: q,
              sanitizedQuery: q,
              normalizedQuery: q,
              tokens: q ? [q] : [],
              coreTokens: q ? [q] : [],
              scope: "all",
              categorySlug: null,
              subcategorySlug: null,
              city: null,
              area: null,
              deliveryType: null,
              minExperience: null,
              minPrice: null,
              maxPrice: null,
              minRating: null,
              sort: "relevance",
              page: 1,
              pageSize: 12,
              hasActiveSearch: Boolean(q),
            },
            services: [],
            providers,
            totalServicesCount: 0,
            totalProvidersCount: providers.length,
            totalResultsCount: providers.length,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            matchedCategories: [],
            matchedSubcategories: [],
            categories: [],
            suggestions: [],
            metadata: {
              hasRatings: false,
              minPriceInCatalog: null,
              maxPriceInCatalog: null,
              availableCities: [],
              availableAreas: [],
              maxExperienceInCatalog: 15,
            },
            error: null,
          },
          meta: { requestId: "req-ok" },
        });
        return;
      }

      sendJson(res, 404, { success: false, error: { code: "NOT_FOUND", message: "Not found" } });
    });

    try {
      await withEnv(
        {
          DALILAK_CATALOG_ADAPTER_ENABLED: "true",
          DALILAK_API_BASE_URL: stub.baseUrl,
          NEXT_PUBLIC_SUPABASE_URL: undefined,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
        },
        async () => {
          // 1. Valid match via executeMarketplaceSearch & /api/search
          mode = "match";
          const matched = await executeMarketplaceSearch({ query: "مبرمج" });
          assert.equal(matched.error, null);
          assert.equal(matched.providers.length, 1);

          const quickOk = await getQuickSearch(
            new NextRequest("http://localhost:3000/api/search?q=%D9%85%D8%A8%D8%B1%D9%85%D8%AC", {
              headers: { "x-forwarded-for": "198.51.100.11" },
            }),
          );
          assert.equal(quickOk.status, 200);
          const okBody = await quickOk.json();
          assert.equal(okBody.error, null);
          assert.equal(okBody.providers.length, 1);

          // 2. Genuine no-match returns clean 200 with error=null
          mode = "empty";
          const quickEmpty = await getQuickSearch(
            new NextRequest("http://localhost:3000/api/search?q=no-match-9988", {
              headers: { "x-forwarded-for": "198.51.100.12" },
            }),
          );
          assert.equal(quickEmpty.status, 200);
          const emptyBody = await quickEmpty.json();
          assert.equal(emptyBody.error, null);
          assert.equal(emptyBody.totalResultsCount, 0);

          // 3. Overlong query returns 400 INVALID_QUERY
          const quickLong = await getQuickSearch(
            new NextRequest(`http://localhost:3000/api/search?q=${"a".repeat(125)}`, {
              headers: { "x-forwarded-for": "198.51.100.13" },
            }),
          );
          assert.equal(quickLong.status, 400);
          assert.equal((await quickLong.json()).error?.code, "INVALID_QUERY");

          // 4. Upstream 429 propagates 429 RATE_LIMITED
          mode = "rate_limit";
          const quickRl = await getQuickSearch(
            new NextRequest("http://localhost:3000/api/search?q=Laravel", {
              headers: { "x-forwarded-for": "198.51.100.14" },
            }),
          );
          assert.equal(quickRl.status, 429);
          assert.equal((await quickRl.json()).error?.code, "RATE_LIMITED");

          // 5. Database outage returns 503 SEARCH_FAILED — NEVER empty 200!
          mode = "db_outage";
          const outageRes = await executeMarketplaceSearch({ query: "Laravel" });
          assert.equal(outageRes.error?.code, "SEARCH_FAILED");

          const quickOutage = await getQuickSearch(
            new NextRequest("http://localhost:3000/api/search?q=Laravel", {
              headers: { "x-forwarded-for": "198.51.100.15" },
            }),
          );
          assert.equal(quickOutage.status, 503);
          assert.equal((await quickOutage.json()).error?.code, "SEARCH_FAILED");
          assert.equal(quickOutage.headers.get("cache-control"), "no-store");
        },
      );
    } finally {
      await stub.close();
    }
  });
});

describe("R03 Parity Guards (T-CAT-02, F-029, Strict Homepage Preservation & Fixtures)", () => {
  it("keeps /design-system returning 404 via notFound() (T-CAT-02)", () => {
    const file = fs.readFileSync(
      path.join(ROOT, "src/app/[locale]/(public)/design-system/page.tsx"),
      "utf8",
    );
    assert.match(file, /notFound\(\)/);
  });

  it("verifies F-029 ROUTES.provider.reviews constant has zero callers in src/ (T-PRV-06)", () => {
    const srcDir = path.join(ROOT, "src");
    const matches: string[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
          const text = fs.readFileSync(full, "utf8");
          if (
            text.includes("ROUTES.provider.reviews") ||
            (text.includes("/workspace/reviews") &&
              !full.endsWith(path.join("lib", "constants", "index.ts")))
          ) {
            matches.push(path.relative(ROOT, full));
          }
        }
      }
    };

    walk(srcDir);
    assert.deepEqual(matches, []);
  });

  it("preserves all homepage sections untouched in src/app/[locale]/page.tsx", () => {
    const homePage = fs.readFileSync(
      path.join(ROOT, "src/app/[locale]/page.tsx"),
      "utf8",
    );
    for (const component of [
      "HomepageScrollExperience",
      "HeroSection",
      "FloatingShowcaseCarousel",
      "CategorySection",
      "FeaturedProviders",
      "HowItWorks",
      "WhyDalilakSection",
      "ProviderBenefitsSection",
      "HomeFaqSection",
      "CallToAction",
      "FloatingAiChatbotLauncher",
    ]) {
      assert.ok(
        homePage.includes(component),
        `Expected preserved homepage component ${component}`,
      );
    }
  });

  it("maintains R03 synthetic search fixtures manifest and OpenAPI operations", () => {
    const fixtures = JSON.parse(
      fs.readFileSync(
        path.join(ROOT, "recovery/evidence/r03-search-fixtures.json"),
        "utf8",
      ),
    );
    for (const key of [
      "programmer",
      "teacher",
      "designer",
      "suspended",
      "unpublished_draft",
      "no_eligible_service",
    ]) {
      assert.ok(fixtures.providers[key], `Missing fixture provider: ${key}`);
    }

    const openApi = fs.readFileSync(
      path.join(ROOT, "backend/openapi/openapi.yaml"),
      "utf8",
    );
    for (const endpoint of [
      "/api/v1/public/home:",
      "/api/v1/public/operations-policy:",
      "/api/v1/public/categories:",
      "/api/v1/public/categories/{slug}:",
      "/api/v1/public/locations:",
      "/api/v1/search:",
      "/api/v1/public/providers:",
      "/api/v1/public/providers/{slug}:",
      "/api/v1/public/providers/{id}/contact:",
      "/api/v1/public/services:",
      "/api/v1/public/services/{id}:",
      "/api/v1/favorites/providers:",
      "/api/v1/favorites/providers/{providerId}:",
    ]) {
      assert.ok(
        openApi.includes(endpoint),
        `OpenAPI missing R03 endpoint: ${endpoint}`,
      );
    }
  });
});
