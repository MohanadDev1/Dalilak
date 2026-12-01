import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computeBayesianRatingNormalized,
  qualifiesForHighDemandBadge,
  rankRecommendationCandidates,
  resolveEffectiveWeights,
} from "@/features/ai/recommendations/scoring";
import type { RecommendationCandidate } from "@/features/ai/recommendations/types";

function makeCandidate(
  overrides: Partial<RecommendationCandidate> & {
    serviceId: string;
    providerOverrides?: Partial<RecommendationCandidate["provider"]>;
    demandOverrides?: Partial<RecommendationCandidate["demand"]>;
  },
): RecommendationCandidate {
  const { providerOverrides, demandOverrides, serviceId, ...rest } = overrides;
  return {
    serviceId,
    serviceSlug: `svc-${serviceId}`,
    titleAr: "دروس خصوصية في الرياضيات للمرحلة الثانوية",
    titleEn: "High School Math Private Tutoring",
    descriptionAr: "شرح منهج الرياضيات للثانوية مع مراجعة الاختبارات.",
    descriptionEn: "Comprehensive high school math tutoring.",
    categoryId: "11111111-1111-4111-8111-111111111101",
    categorySlug: "educational-services",
    categoryNameAr: "الخدمات التعليمية",
    categoryNameEn: "Educational Services",
    subcategoryId: "22222222-2222-4222-8222-222222220101",
    subcategorySlug: "private-tutoring",
    subcategoryNameAr: "الدروس الخصوصية",
    subcategoryNameEn: "Private tutoring",
    pricingModel: "hourly",
    priceAmount: 4000,
    currencyCode: "YER",
    pricingUnit: "ساعة",
    deliveryType: "both",
    city: "تعز",
    area: "مديرية القاهرة",
    coverImageUrl: null,
    averageRating: 4.7,
    reviewCount: 10,
    ...rest,
    provider: {
      id: `prov-${serviceId}`,
      slug: `provider-${serviceId}`,
      displayName: `أ. مقدم ${serviceId}`,
      avatarUrl: null,
      headlineAr: "مدرس رياضيات ثانوي",
      headlineEn: "High School Math Tutor",
      bioAr: "خبرة في تدريس الرياضيات للثانوية وتبسيط المسائل.",
      bioEn: null,
      primaryCategoryId: "11111111-1111-4111-8111-111111111101",
      primarySpecialization: "رياضيات للمرحلة الثانوية",
      skills: ["رياضيات", "ثانوية", "جبر", "تفاضل"],
      yearsOfExperience: 5,
      experienceSummary: "تدريس طلاب المرحلة الثانوية",
      city: "تعز",
      area: "مديرية القاهرة",
      deliveryPreference: "both",
      verificationStatus: "verified",
      isVerified: true,
      isAvailable: true,
      ...providerOverrides,
    },
    demand: {
      serviceTotalRequests: 0,
      serviceCompletedRequests: 0,
      serviceRecentRequests30d: 0,
      providerTotalRequests: 0,
      providerCompletedRequests: 0,
      providerRecentRequests30d: 0,
      qualificationsCount: 1,
      portfolioCount: 1,
      ...demandOverrides,
    },
  };
}

describe("AI-04 — Bayesian Rating & Real Demand Rules", () => {
  it("prevents a single 5-star review from outranking 15 reviews at 4.8 stars", () => {
    const oneFiveStar = computeBayesianRatingNormalized(5.0, 1);
    const fifteenStrong = computeBayesianRatingNormalized(4.8, 15);
    assert.ok(
      fifteenStrong > oneFiveStar,
      `Expected 15x4.8 (${fifteenStrong}) to outrank 1x5.0 (${oneFiveStar})`,
    );

    const providerOneReview = makeCandidate({
      serviceId: "one-review",
      averageRating: 5.0,
      reviewCount: 1,
    });
    const providerManyReviews = makeCandidate({
      serviceId: "many-reviews",
      averageRating: 4.8,
      reviewCount: 15,
    });

    const ranked = rankRecommendationCandidates({
      candidates: [providerOneReview, providerManyReviews],
      criteria: {
        queryText: "رياضيات ثانوية",
        categorySlug: "educational-services",
        deliveryType: "in_person",
        city: "تعز",
      },
      locale: "ar",
    });

    assert.equal(ranked.items[0]?.serviceId, "many-reviews");
  });

  it("never grants the High Demand badge without real service_requests backing it", () => {
    assert.equal(
      qualifiesForHighDemandBadge({
        serviceTotalRequests: 0,
        serviceCompletedRequests: 0,
        serviceRecentRequests30d: 0,
        providerTotalRequests: 0,
        providerCompletedRequests: 0,
        providerRecentRequests30d: 0,
      }),
      false,
    );
    assert.equal(
      qualifiesForHighDemandBadge({
        serviceTotalRequests: 2,
        serviceCompletedRequests: 1,
        serviceRecentRequests30d: 1,
        providerTotalRequests: 2,
        providerCompletedRequests: 1,
        providerRecentRequests30d: 1,
      }),
      false,
    );
    assert.equal(
      qualifiesForHighDemandBadge({
        serviceTotalRequests: 4,
        serviceCompletedRequests: 2,
        serviceRecentRequests30d: 2,
        providerTotalRequests: 4,
        providerCompletedRequests: 2,
        providerRecentRequests30d: 2,
      }),
      true,
    );
  });
});

describe("AI-04 — Location, Remote Neutrality, Verification Separation & Near Matches", () => {
  it("enforces location for in-person services and marks other-city providers as near matches with explicit difference", () => {
    const taizTutor = makeCandidate({
      serviceId: "taiz-tutor",
      city: "تعز",
      providerOverrides: { city: "تعز" },
    });
    const sanaaTutor = makeCandidate({
      serviceId: "sanaa-tutor",
      city: "صنعاء",
      providerOverrides: { city: "صنعاء" },
    });

    const result = rankRecommendationCandidates({
      candidates: [sanaaTutor, taizTutor],
      criteria: {
        queryText: "رياضيات ثانوية",
        categorySlug: "educational-services",
        deliveryType: "in_person",
        city: "تعز",
      },
      locale: "ar",
    });

    assert.equal(result.matchStatus, "exact");
    assert.equal(result.items.length, 1);
    assert.equal(result.items[0]?.serviceId, "taiz-tutor");

    // When ONLY Sana'a tutor exists for a Taiz in-person query -> return near-match clearly flagged!
    const nearOnly = rankRecommendationCandidates({
      candidates: [sanaaTutor],
      criteria: {
        queryText: "رياضيات ثانوية",
        categorySlug: "educational-services",
        deliveryType: "in_person",
        city: "تعز",
      },
      locale: "ar",
    });

    assert.equal(nearOnly.matchStatus, "near");
    assert.equal(nearOnly.items[0]?.matchTier, "near");
    assert.ok(nearOnly.items[0]?.differences.includes("different_city"));
    assert.ok(nearOnly.notice);
  });

  it("redistributes location weight to zero for remote services so all remote providers compete fairly", () => {
    const weights = resolveEffectiveWeights({
      queryText: "رياضيات",
      deliveryType: "remote",
      city: "تعز",
    });
    assert.equal(weights.locationFit, 0);

    const sum = Object.values(weights).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 0.001);

    const adenRemote = makeCandidate({
      serviceId: "aden-remote",
      city: "عدن",
      deliveryType: "remote",
      providerOverrides: { city: "عدن", deliveryPreference: "remote" },
    });

    const ranked = rankRecommendationCandidates({
      candidates: [adenRemote],
      criteria: {
        queryText: "رياضيات ثانوية",
        deliveryType: "remote",
        city: "تعز",
      },
      locale: "ar",
    });

    assert.equal(ranked.matchStatus, "exact");
    assert.equal(ranked.items[0]?.matchTier, "exact");
    assert.equal(ranked.items[0]?.differences.length, 0);
  });

  it("keeps verification strictly distinct from ratings and handles empty DB results honestly", () => {
    const verifiedUnrated = makeCandidate({
      serviceId: "ver-unrated",
      averageRating: null,
      reviewCount: 0,
      providerOverrides: { verificationStatus: "verified", isVerified: true },
    });
    const unverifiedRated = makeCandidate({
      serviceId: "unver-rated",
      averageRating: 4.9,
      reviewCount: 12,
      providerOverrides: { verificationStatus: "unverified", isVerified: false },
    });

    const ranked = rankRecommendationCandidates({
      candidates: [verifiedUnrated, unverifiedRated],
      criteria: { queryText: "رياضيات" },
      locale: "ar",
    });

    const vItem = ranked.items.find((i) => i.serviceId === "ver-unrated")!;
    const uItem = ranked.items.find((i) => i.serviceId === "unver-rated")!;
    assert.equal(vItem.provider.isVerified, true);
    assert.equal(vItem.averageRating, null);
    assert.equal(vItem.reviewCount, 0);
    assert.equal(uItem.provider.isVerified, false);
    assert.equal(uItem.averageRating, 4.9);
    assert.equal(uItem.isSponsored, false);

    // Empty database -> honest no_results, zero fabricated items
    const empty = rankRecommendationCandidates({
      candidates: [],
      criteria: { queryText: "خدمة غير موجودة" },
      locale: "ar",
    });
    assert.equal(empty.matchStatus, "no_results");
    assert.equal(empty.items.length, 0);
    assert.ok(empty.notice);
  });

  it("flags over-budget services transparently and rewards within-budget matches", () => {
    const affordable = makeCandidate({
      serviceId: "affordable",
      priceAmount: 3500,
    });
    const expensive = makeCandidate({
      serviceId: "expensive",
      priceAmount: 15000,
    });

    const ranked = rankRecommendationCandidates({
      candidates: [expensive, affordable],
      criteria: {
        queryText: "رياضيات ثانوية",
        maxBudget: 5000,
      },
      locale: "ar",
    });

    assert.equal(ranked.matchStatus, "exact");
    assert.equal(ranked.items[0]?.serviceId, "affordable");
    assert.ok(ranked.items[0]?.matchReasons.includes("within_budget"));

    const expensiveOnly = rankRecommendationCandidates({
      candidates: [expensive],
      criteria: {
        queryText: "رياضيات ثانوية",
        maxBudget: 5000,
      },
      locale: "ar",
    });
    assert.equal(expensiveOnly.matchStatus, "near");
    assert.ok(expensiveOnly.items[0]?.differences.includes("above_budget"));
  });
});
