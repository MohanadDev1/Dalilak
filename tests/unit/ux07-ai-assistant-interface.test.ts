import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";

import { EMPTY_CUSTOMER_SLOTS } from "@/features/ai/customer/schemas";
import type {
  RankedRecommendationItem,
  RecommendationEngineResult,
} from "@/features/ai/recommendations/types";
import {
  __resetAssistantContinuityForTests,
  ASSISTANT_CONTINUITY_STORAGE_KEY,
  ASSISTANT_CONTINUITY_TTL_MS,
  clearAssistantContinuityState,
  deduplicateProviderResults,
  deduplicateRecommendationItems,
  loadAssistantContinuityState,
  resolveAccountScope,
  resolveActiveRecommendationMessageIds,
  sanitizeMessagesForContinuity,
  saveAssistantContinuityState,
  shouldAutoSubmitInitialQuery,
  subscribeAssistantContinuity,
  type ContinuityStorageLike,
  type UnifiedChatMessage,
} from "@/features/ai/customer/components/assistant-continuity";

const ROOT = process.cwd();

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function createMockStorage(): ContinuityStorageLike & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  return {
    store,
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
    removeItem(key: string) {
      store.delete(key);
    },
  };
}

function makeRecommendationItem(
  serviceId: string,
  providerId = `prov-${serviceId}`,
): RankedRecommendationItem {
  return {
    serviceId,
    serviceSlug: `service-${serviceId}`,
    titleAr: `خدمة ${serviceId}`,
    titleEn: `Service ${serviceId}`,
    descriptionAr: "وصف حقيقي",
    descriptionEn: "Real description",
    categoryNameAr: "تقنية",
    categoryNameEn: "Tech",
    subcategoryNameAr: null,
    subcategoryNameEn: null,
    deliveryType: "remote",
    pricingModel: "fixed",
    priceAmount: 100,
    currencyCode: "USD",
    pricingUnit: "project",
    city: "صنعاء",
    area: null,
    coverImageUrl: null,
    averageRating: 4.8,
    reviewCount: 12,
    hasHighDemandBadge: false,
    realRequestCount: 9,
    profileCompletionPercent: 95,
    isSponsored: false,
    matchTier: "exact",
    totalScore: 92,
    breakdown: {
      serviceRelevance: 30,
      specializationSkills: 15,
      locationFit: 10,
      deliveryFit: 10,
      ratingBayesian: 10,
      verificationStatus: 5,
      profileCompleteness: 5,
      realDemand: 3,
      budgetFit: 2,
      availability: 2,
    },
    matchReasons: ["service_match"],
    differences: [],
    provider: {
      id: providerId,
      slug: `provider-${providerId}`,
      displayName: `مقدم ${providerId}`,
      avatarUrl: null,
      headlineAr: "مطور برمجيات",
      headlineEn: "Software Engineer",
      primarySpecialization: "تطوير مواقع",
      city: "صنعاء",
      area: null,
      yearsOfExperience: 5,
      isVerified: true,
      isAvailable: true,
    },
  };
}

function makeRecommendationResult(
  items: RankedRecommendationItem[],
): RecommendationEngineResult {
  return {
    searchId: "search-1",
    matchStatus: items.length > 0 ? "exact" : "no_results",
    items,
    exactCount: items.length,
    nearCount: 0,
    weightsUsed: {
      serviceRelevance: 0.3,
      specializationSkills: 0.15,
      locationFit: 0.1,
      deliveryFit: 0.1,
      ratingBayesian: 0.1,
      verificationStatus: 0.05,
      profileCompleteness: 0.05,
      realDemand: 0.05,
      budgetFit: 0.05,
      availability: 0.05,
    },
    notice: null,
    locale: "ar",
  };
}

describe("UX07 — AI Assistant Continuity, Account Isolation & Deduplication", () => {
  beforeEach(() => {
    __resetAssistantContinuityForTests();
  });

  it("preserves full active conversation state across floating widget and /assistant", () => {
    const storage = createMockStorage();
    const scope = resolveAccountScope("user-123-abc");
    const rec = makeRecommendationResult([
      makeRecommendationItem("svc-1"),
      makeRecommendationItem("svc-2"),
    ]);

    const messages: UnifiedChatMessage[] = [
      { id: "u-1", role: "user", content: "أحتاج مطور مواقع عن بُعد" },
      {
        id: "a-1",
        role: "assistant",
        content: "وجدت لك أفضل الخيارات المتاحة:",
        isStreaming: true, // must be stripped on continuity save
        searchId: "search-1",
        recommendations: rec,
      },
    ];

    const notifiedSources: string[] = [];
    const unsubscribe = subscribeAssistantContinuity((_snap, sourceId) => {
      notifiedSources.push(sourceId);
    });

    saveAssistantContinuityState(
      {
        accountScope: scope,
        locale: "ar",
        sessionId: "sess-widget-1",
        context: {
          sessionId: "sess-widget-1",
          activeMode: "service_discovery",
          activeIntent: "SERVICE_DISCOVERY",
          activeTopic: "تطوير مواقع",
          activeDomain: "tech",
          conversationSummary: null,
          activeSearchId: "search-1",
          activeSearchFingerprint: "fp-1",
          activeSlots: {
            ...EMPTY_CUSTOMER_SLOTS,
            needSummary: "تطوير موقع إلكتروني",
            deliveryType: "remote",
          },
          lastAskedSlot: null,
          lastResultSummaries: [],
        },
        activeSearchId: "search-1",
        messages,
        slots: {
          ...EMPTY_CUSTOMER_SLOTS,
          needSummary: "تطوير موقع إلكتروني",
          deliveryType: "remote",
          maxBudget: 500,
          currencyCode: "USD",
        },
        recommendations: rec,
        providerResults: null,
        snapshots: [],
        inputValue: "هل يوجد خيار أسرع؟",
        lastConsumedInitialQuery: "أحتاج مطور مواقع عن بُعد",
      },
      { sourceId: "widget-instance", storage, now: 1_000_000 },
    );

    unsubscribe();
    assert.deepEqual(notifiedSources, ["widget-instance"]);

    // Stored payload must NEVER leak raw user ID
    const rawStored = storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY) ?? "";
    assert.ok(rawStored.length > 0);
    assert.ok(!rawStored.includes("user-123-abc"));

    // Restoring in /assistant for the same account transfers all state cleanly
    const restored = loadAssistantContinuityState(scope, {
      storage,
      now: 1_005_000,
    });
    assert.ok(restored);
    assert.equal(restored.sessionId, "sess-widget-1");
    assert.equal(restored.activeSearchId, "search-1");
    assert.equal(restored.messages.length, 2);
    assert.equal(restored.messages[1]?.isStreaming, false);
    assert.equal(restored.slots.deliveryType, "remote");
    assert.equal(restored.slots.maxBudget, 500);
    assert.equal(restored.recommendations?.items.length, 2);
    assert.equal(restored.inputValue, "هل يوجد خيار أسرع؟");
    assert.equal(
      restored.lastConsumedInitialQuery,
      "أحتاج مطور مواقع عن بُعد",
    );
  });

  it("prevents conversation leakage across accounts and guest transitions by purging immediately", () => {
    const storage = createMockStorage();
    const userAScope = resolveAccountScope("user-aaa");
    const userBScope = resolveAccountScope("user-bbb");
    const guestScope = resolveAccountScope(null);

    assert.equal(guestScope, "guest");
    assert.notEqual(userAScope, userBScope);
    assert.notEqual(userAScope, guestScope);

    saveAssistantContinuityState(
      {
        accountScope: userAScope,
        locale: "ar",
        sessionId: "sess-a",
        context: null,
        activeSearchId: null,
        messages: [{ id: "u-1", role: "user", content: "رسالة خاصة بالحساب أ" }],
        slots: { ...EMPTY_CUSTOMER_SLOTS },
        recommendations: null,
        providerResults: null,
        snapshots: [],
        inputValue: "مسودة الحساب أ",
        lastConsumedInitialQuery: null,
      },
      { storage, now: 1_000_000 },
    );

    // Switching to User B MUST return null AND wipe storage immediately
    const leakToB = loadAssistantContinuityState(userBScope, {
      storage,
      now: 1_001_000,
    });
    assert.equal(leakToB, null);
    assert.equal(storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY), null);

    // Save again for User A and verify sign-out to guest also purges immediately
    saveAssistantContinuityState(
      {
        accountScope: userAScope,
        locale: "ar",
        sessionId: "sess-a-2",
        context: null,
        activeSearchId: null,
        messages: [{ id: "u-2", role: "user", content: "رسالة أخرى" }],
        slots: { ...EMPTY_CUSTOMER_SLOTS },
        recommendations: null,
        providerResults: null,
        snapshots: [],
        inputValue: "",
        lastConsumedInitialQuery: null,
      },
      { storage, now: 1_002_000 },
    );

    const leakToGuest = loadAssistantContinuityState(guestScope, {
      storage,
      now: 1_003_000,
    });
    assert.equal(leakToGuest, null);
    assert.equal(storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY), null);
  });

  it("purges expired continuity snapshots automatically after TTL", () => {
    const storage = createMockStorage();
    const scope = resolveAccountScope("user-ttl");

    saveAssistantContinuityState(
      {
        accountScope: scope,
        locale: "en",
        sessionId: "sess-old",
        context: null,
        activeSearchId: null,
        messages: [{ id: "u-1", role: "user", content: "Old message" }],
        slots: { ...EMPTY_CUSTOMER_SLOTS },
        recommendations: null,
        providerResults: null,
        snapshots: [],
        inputValue: "",
        lastConsumedInitialQuery: null,
      },
      { storage, now: 1_000_000 },
    );

    const expired = loadAssistantContinuityState(scope, {
      storage,
      now: 1_000_000 + ASSISTANT_CONTINUITY_TTL_MS + 1,
    });
    assert.equal(expired, null);
    assert.equal(storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY), null);
  });

  it("prevents duplicate ?q= submissions across hydration, refresh, and navigation", () => {
    const existingMessages: UnifiedChatMessage[] = [
      { id: "u-1", role: "user", content: "أريد مدرس رياضيات" },
      { id: "a-1", role: "assistant", content: "تفضل النتائج..." },
    ];

    // Not hydrated yet -> never auto-submit
    assert.equal(
      shouldAutoSubmitInitialQuery({
        initialQuery: "أريد مصمم شعارات",
        messages: [],
        lastConsumedInitialQuery: null,
        phase: "idle",
        isHydrated: false,
      }),
      false,
    );

    // Already consumed query -> never re-submit on refresh or back/forward
    assert.equal(
      shouldAutoSubmitInitialQuery({
        initialQuery: "أريد مصمم شعارات",
        messages: [],
        lastConsumedInitialQuery: "أريد مصمم شعارات",
        phase: "idle",
        isHydrated: true,
      }),
      false,
    );

    // Already present in transferred conversation -> never duplicate
    assert.equal(
      shouldAutoSubmitInitialQuery({
        initialQuery: "  أريد مدرس رياضيات  ",
        messages: existingMessages,
        lastConsumedInitialQuery: null,
        phase: "idle",
        isHydrated: true,
      }),
      false,
    );

    // Active in-flight request -> never duplicate
    assert.equal(
      shouldAutoSubmitInitialQuery({
        initialQuery: "سؤال جديد",
        messages: [],
        lastConsumedInitialQuery: null,
        phase: "thinking",
        isHydrated: true,
      }),
      false,
    );

    // Brand-new query when hydrated and idle -> submit once
    assert.equal(
      shouldAutoSubmitInitialQuery({
        initialQuery: "أريد مصمم شعارات",
        messages: existingMessages,
        lastConsumedInitialQuery: "أريد مدرس رياضيات",
        phase: "idle",
        isHydrated: true,
      }),
      true,
    );
  });

  it("strips empty streaming stubs and deduplicates recommendation/provider cards cleanly", () => {
    const dupItems = deduplicateRecommendationItems([
      makeRecommendationItem("svc-1"),
      makeRecommendationItem("svc-2"),
      makeRecommendationItem("svc-1"),
    ]);
    assert.deepEqual(
      dupItems.map((i) => i.serviceId),
      ["svc-1", "svc-2"],
    );

    const dupProviders = deduplicateProviderResults([
      {
        id: "p-1",
        slug: "p-1",
        displayName: "مقدم 1",
        headlineAr: null,
        headlineEn: null,
        primarySpecialization: null,
        city: null,
        area: null,
        deliveryPreference: "remote",
        isVerified: true,
        isAvailable: true,
        rating: 4.9,
        reviewCount: 4,
        publishedServicesCount: 2,
      },
      {
        id: "p-1",
        slug: "p-1",
        displayName: "مقدم 1 مكرر",
        headlineAr: null,
        headlineEn: null,
        primarySpecialization: null,
        city: null,
        area: null,
        deliveryPreference: "remote",
        isVerified: true,
        isAvailable: true,
        rating: 4.9,
        reviewCount: 4,
        publishedServicesCount: 2,
      },
    ]);
    assert.equal(dupProviders.length, 1);

    const sanitized = sanitizeMessagesForContinuity([
      { id: "u-1", role: "user", content: "مرحبا" },
      { id: "a-empty", role: "assistant", content: "   ", isStreaming: true },
      {
        id: "a-valid",
        role: "assistant",
        content: "أهلاً بك",
        isStreaming: true,
      },
    ]);
    assert.equal(sanitized.length, 2);
    assert.equal(sanitized[1]?.id, "a-valid");
    assert.equal(sanitized[1]?.isStreaming, false);

    // Only ONE active assistant turn should own inline cards at any time
    const messagesWithHistory: UnifiedChatMessage[] = [
      {
        id: "a-old-prov",
        role: "assistant",
        content: "مقدمون سابقون",
        providerResults: dupProviders,
      },
      {
        id: "a-latest-prov",
        role: "assistant",
        content: "أحدث مقدمين",
        providerResults: dupProviders,
      },
    ];
    const providerSelection = resolveActiveRecommendationMessageIds(
      messagesWithHistory,
      null,
    );
    assert.equal(providerSelection.activeServiceMessageId, null);
    assert.equal(providerSelection.activeProviderMessageId, "a-latest-prov");

    const messagesWithActiveService: UnifiedChatMessage[] = [
      ...messagesWithHistory,
      {
        id: "a-svc",
        role: "assistant",
        content: "خدمات مطابقة",
        searchId: "search-99",
        recommendations: makeRecommendationResult(dupItems),
      },
    ];
    const serviceSelection = resolveActiveRecommendationMessageIds(
      messagesWithActiveService,
      "search-99",
    );
    assert.equal(serviceSelection.activeServiceMessageId, "a-svc");
    assert.equal(serviceSelection.activeProviderMessageId, null);

    // Clearing continuity removes memory + storage cleanly
    const storage = createMockStorage();
    storage.setItem(ASSISTANT_CONTINUITY_STORAGE_KEY, "test");
    clearAssistantContinuityState({ storage });
    assert.equal(storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY), null);
  });
});

describe("UX07 — Assistant UI Components & Strict Constraint Invariants", () => {
  it("renders recommendations inline inside CustomerAssistantWorkspace without a duplicate bottom section", () => {
    const workspace = readSource(
      "src/features/ai/customer/components/customer-assistant-workspace.tsx",
    );

    assert.ok(workspace.includes("resolveActiveRecommendationMessageIds"));
    assert.ok(workspace.includes("shouldAutoSubmitInitialQuery"));
    assert.ok(workspace.includes("deduplicateRecommendationItems"));
    assert.ok(workspace.includes("deduplicateProviderResults"));
    assert.ok(workspace.includes("prepareForNavigation"));
    // No old cramped 480px chat box or separated bottom section
    assert.ok(!workspace.includes("max-h-[480px]"));
    assert.ok(!workspace.includes("Separated Real Database Results Section"));
    // Authorized savedConversations exposed conditionally via existing endpoints (no localStorage)
    assert.ok(workspace.includes("hasAuthorizedSavedConversations"));
    assert.ok(workspace.includes("/api/ai/customer/conversations/"));
    assert.ok(!workspace.includes("localStorage"));
    // Clear streaming/stop/retry/dismiss & multiline composer + mobile viewport support
    assert.ok(workspace.includes('tAi("states.streaming")'));
    assert.ok(workspace.includes('role="status"'));
    assert.ok(workspace.includes("dismissError"));
    assert.ok(workspace.includes("<textarea"));
    assert.ok(workspace.includes("visualViewport"));
  });

  it("equips FloatingAiChatbotWidget with continuity handoff, mobile keyboard adaptation, focus return, and deduped cards", () => {
    const widget = readSource(
      "src/features/ai/customer/components/floating-ai-chatbot-widget.tsx",
    );

    assert.ok(widget.includes("resolveActiveRecommendationMessageIds"));
    assert.ok(widget.includes("deduplicateRecommendationItems"));
    assert.ok(widget.includes("deduplicateProviderResults"));
    assert.ok(widget.includes("prepareForNavigation"));
    assert.ok(widget.includes("visualViewport"));
    assert.ok(widget.includes("launcherRef"));
    assert.ok(widget.includes("hasServiceStickyBar"));
    assert.ok(widget.includes("hasMobileBottomNav"));
    assert.ok(widget.includes('tAi("states.streaming")'));
    assert.ok(widget.includes("dismissError"));
    assert.ok(widget.includes("<textarea"));
    assert.ok(!widget.includes("localStorage"));
  });

  it("passes accountScope from all assistant mount points for strict account isolation", () => {
    const mountPoints = [
      "src/app/[locale]/(public)/assistant/page.tsx",
      "src/app/[locale]/(public)/layout.tsx",
      "src/app/[locale]/(customer)/layout.tsx",
      "src/app/[locale]/customer/layout.tsx",
      "src/app/[locale]/page.tsx",
    ];

    for (const file of mountPoints) {
      const src = readSource(file);
      assert.ok(
        src.includes("accountScope="),
        `Expected ${file} to pass accountScope to assistant UI`,
      );
    }
  });

  it("keeps Ai translation namespace in 100% AR/EN key parity", () => {
    const ar = JSON.parse(readSource("messages/ar.json")) as {
      Ai: Record<string, unknown>;
    };
    const en = JSON.parse(readSource("messages/en.json")) as {
      Ai: Record<string, unknown>;
    };

    const flattenKeys = (obj: unknown, prefix = ""): string[] => {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
      return Object.entries(obj as Record<string, unknown>).flatMap(([k, v]) => {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          return flattenKeys(v, next);
        }
        return [next];
      });
    };

    const arKeys = flattenKeys(ar.Ai).sort();
    const enKeys = flattenKeys(en.Ai).sort();
    assert.deepEqual(arKeys, enKeys);
  });
});
