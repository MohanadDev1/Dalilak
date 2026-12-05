import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { buildSearchHref, parseNormalizedSearchCriteria } from "@/features/search/utils";

const ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

describe("UX02 — Marketplace Discovery Bugs & Harmonization", () => {
  it("renders SearchFilterDrawer only once on mobile in UnifiedSearchView", () => {
    const searchView = readProjectFile(
      "src/features/search/components/unified-search-view.tsx",
    );
    const occurrences = searchView.match(/<SearchFilterDrawer\b/g) ?? [];
    assert.equal(
      occurrences.length,
      1,
      `Expected exactly 1 <SearchFilterDrawer> mount, found ${occurrences.length}`,
    );
  });

  it("clears both minPrice and maxPrice when removing combined priceRange filter chip", () => {
    const activeBar = readProjectFile(
      "src/features/search/components/search-active-filters-bar.tsx",
    );
    const searchView = readProjectFile(
      "src/features/search/components/unified-search-view.tsx",
    );
    assert.ok(activeBar.includes('key: "priceRange"'));
    assert.ok(searchView.includes('case "priceRange":'));
    assert.ok(
      searchView.includes("navigateWithParams({ minPrice: null, maxPrice: null })"),
    );

    const clearedHref = buildSearchHref({
      query: "تصميم",
      minPrice: null,
      maxPrice: null,
    });
    const parsed = parseNormalizedSearchCriteria({ query: "تصميم" });
    assert.equal(clearedHref.includes("minPrice"), false);
    assert.equal(clearedHref.includes("maxPrice"), false);
    assert.equal(parsed.minPrice, null);
    assert.equal(parsed.maxPrice, null);
  });

  it("uses independent servicesPage and providersPage pagination in /categories/[slug]", () => {
    const pageFile = readProjectFile(
      "src/app/[locale]/(public)/categories/[slug]/page.tsx",
    );
    const detailView = readProjectFile(
      "src/features/categories/components/category-detail-view.tsx",
    );
    const queries = readProjectFile("src/features/categories/queries.ts");

    assert.ok(pageFile.includes("servicesPage"));
    assert.ok(pageFile.includes("providersPage"));
    assert.ok(queries.includes("servicesTotalPages"));
    assert.ok(queries.includes("providersTotalPages"));
    assert.ok(detailView.includes('data-category-services-pagination="true"'));
    assert.ok(detailView.includes('data-category-providers-pagination="true"'));
  });

  it("distinguishes filtered empty states from truly empty catalogs in /services and /search", () => {
    const servicesDir = readProjectFile(
      "src/features/services/components/public-services-directory.tsx",
    );
    const searchView = readProjectFile(
      "src/features/search/components/unified-search-view.tsx",
    );
    assert.ok(servicesDir.includes('tServices("publicNoMatchTitle")'));
    assert.ok(servicesDir.includes('tServices("publicNoMatchForQueryDesc"'));
    assert.ok(servicesDir.includes('tServices("publicNoMatchForFilterDesc")'));
    assert.ok(searchView.includes('tSearch("summary.resultsForFilters"'));
  });

  it("preserves honeycomb and Bento visual identity in /categories while making subcategories contextual on desktop", () => {
    const categoriesDir = readProjectFile(
      "src/features/categories/components/categories-directory.tsx",
    );
    assert.ok(categoriesDir.includes("HoneycombCategoryGrid"));
    assert.ok(categoriesDir.includes("CategoryCard"));
    assert.ok(categoriesDir.includes('data-contextual-subcategories="true"'));
    assert.ok(
      categoriesDir.includes('selectedSlug === "all" && !normalizedQuery'),
    );
  });

  it("harmonizes ProviderCard, ProviderSearchCard, and CategoryDetailView provider cards with SharedProviderCardFrame", () => {
    const providerCard = readProjectFile(
      "src/features/providers/components/provider-card.tsx",
    );
    const searchCard = readProjectFile(
      "src/features/search/components/provider-search-card.tsx",
    );
    const categoryDetail = readProjectFile(
      "src/features/categories/components/category-detail-view.tsx",
    );
    const sharedFrame = readProjectFile(
      "src/features/providers/components/provider-card-shared.tsx",
    );

    assert.ok(providerCard.includes("SharedProviderCardFrame"));
    assert.ok(searchCard.includes("SharedProviderCardFrame"));
    assert.ok(categoryDetail.includes("SharedProviderCardFrame"));
    assert.ok(sharedFrame.includes('data-unified-provider-card="true"'));
    assert.ok(sharedFrame.includes('data-provider-trust-metrics="true"'));
    assert.ok(sharedFrame.includes("ProviderFavoriteButton"));
  });

  it("consolidates provider info and adds non-overlapping mobile sticky request bar on /services/[id]", () => {
    const serviceDetail = readProjectFile(
      "src/features/services/components/public-service-detail.tsx",
    );
    assert.ok(serviceDetail.includes("hideProviderSummaryBanner"));
    assert.ok(serviceDetail.includes('data-mobile-sticky-request-bar="true"'));
    assert.ok(serviceDetail.includes("z-30"));
    assert.ok(serviceDetail.includes("pe-20"));
    assert.ok(serviceDetail.includes("pb-24 lg:pb-0"));
  });

  it("preserves all 5 tabs, consolidates repeated verification/delivery cards, and guards request CTAs on /providers/[slug]", () => {
    const providerProfile = readProjectFile(
      "src/features/providers/components/public-provider-profile.tsx",
    );
    const contactActions = readProjectFile(
      "src/features/providers/components/provider-contact-actions.tsx",
    );

    for (const tabId of ['"all"', '"services"', '"portfolio"', '"credentials"', '"reviews"']) {
      assert.ok(providerProfile.includes(`id: ${tabId}`), `Missing tab ${tabId}`);
    }
    assert.equal(
      providerProfile.includes('tProvider("publicProfile.trustCardTitle")'),
      false,
      "Redundant sidebar Trust & Verification card should be consolidated",
    );
    assert.equal(
      providerProfile.includes('tProvider("deliveryTypes.label")'),
      false,
      "Redundant sidebar Delivery Preference card should be consolidated",
    );
    assert.ok(providerProfile.includes("hasPublishedServices={profile.services.length > 0}"));
    assert.ok(contactActions.includes('tContact("noPublishedServicesNotice")'));
  });

  it("maintains AR/EN i18n key parity for all touched discovery namespaces", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json"));
    const en = JSON.parse(readProjectFile("messages/en.json"));

    assert.deepEqual(
      collectLeafKeys(ar.Categories),
      collectLeafKeys(en.Categories),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Search.summary),
      collectLeafKeys(en.Search.summary),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Services),
      collectLeafKeys(en.Services),
    );
    assert.deepEqual(
      collectLeafKeys(ar.ProviderProfile.publicProfile),
      collectLeafKeys(en.ProviderProfile.publicProfile),
    );
    assert.deepEqual(
      collectLeafKeys(ar.ContactActions),
      collectLeafKeys(en.ContactActions),
    );
  });
});
