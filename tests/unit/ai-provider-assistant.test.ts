import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
} from "@/features/categories/constants";
import { assembleCategoriesWithSubcategories } from "@/features/categories/utils";
import {
  buildDeterministicDescriptionRefinement,
  buildDeterministicGroundedReply,
  buildDeterministicProfileImprovement,
} from "@/features/ai/provider/fallback-helpers";
import {
  buildDeterministicServiceDraft,
  evaluateCategoryMismatchDeterministic,
  verifyTaxonomyAgainstCatalog,
} from "@/features/ai/provider/taxonomy-matcher";

const REAL_CATEGORIES = assembleCategoriesWithSubcategories(
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
  { activeOnly: true },
);

const EDUCATION_CAT = REAL_CATEGORIES.find((c) => c.slug === "educational-services")!;
const CREATIVE_CAT = REAL_CATEGORIES.find((c) => c.slug === "creative-services")!;
const PRIVATE_TUTORING_SUB = EDUCATION_CAT.subcategories.find(
  (s) => s.slug === "private-tutoring",
)!;

describe("AI-02 — Provider Service Creation Draft Assistant", () => {
  it("converts a simple Arabic tutoring sentence into structured suggestions grounded in real DB taxonomy without inventing a price", () => {
    const draft = buildDeterministicServiceDraft({
      prompt: "أنا مدرس رياضيات للمرحلة الثانوية وأعطي دروس خصوصية.",
      categories: REAL_CATEGORIES,
      locale: "ar",
    });

    assert.ok(draft.titleAr.length >= 5);
    assert.ok(draft.descriptionAr.length >= 20);
    assert.equal(draft.categoryId, EDUCATION_CAT.id);
    assert.equal(draft.subcategoryId, PRIVATE_TUTORING_SUB.id);
    assert.equal(draft.priceAmount, null, "Must NEVER fabricate a price when omitted");
    assert.ok(draft.keywords.length > 0);
    assert.ok(draft.missingInfoHints.length > 0);
  });

  it("extracts explicit delivery mode, city, and price only when stated by the provider", () => {
    const draft = buildDeterministicServiceDraft({
      prompt: "أقدم دروس خصوصية في الرياضيات للثانوية حضورياً في تعز بسعر 5000 ريال للساعة.",
      categories: REAL_CATEGORIES,
      locale: "ar",
    });

    assert.equal(draft.deliveryType, "in_person");
    assert.equal(draft.city, "تعز");
    assert.equal(draft.priceAmount, 5000);
    assert.equal(draft.currencyCode, "YER");
    assert.equal(draft.pricingModel, "hourly");
  });
});

describe("AI-02 — Automatic Category Mismatch Detection", () => {
  it("detects when math & physics tutoring is wrongly placed under Graphic Design / Creative Services and suggests Educational Services", () => {
    const check = evaluateCategoryMismatchDeterministic({
      titleAr: "دروس خصوصية رياضيات وفيزياء",
      titleEn: "",
      descriptionAr: "أقدم دروساً خصوصية في الرياضيات والفيزياء لطلاب المرحلة الثانوية.",
      descriptionEn: "",
      selectedCategoryId: CREATIVE_CAT.id,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });

    assert.equal(check.isMismatch, true);
    assert.ok(check.confidence >= 0.65);
    assert.equal(check.suggestedCategoryId, EDUCATION_CAT.id);
    assert.equal(check.suggestedSubcategoryId, PRIVATE_TUTORING_SUB.id);
    assert.ok(check.reason.includes(EDUCATION_CAT.nameAr));
  });

  it("never accepts or returns an invented category outside the real DB catalog", () => {
    const verified = verifyTaxonomyAgainstCatalog(REAL_CATEGORIES, {
      categorySlug: "non-existent-hallucinated-category",
      subcategorySlug: "fake-subcategory",
    });

    assert.equal(verified.category, null);
    assert.equal(verified.subcategory, null);

    // Cross-category subcategory mismatch must also be rejected
    const crossVerified = verifyTaxonomyAgainstCatalog(REAL_CATEGORIES, {
      categoryId: CREATIVE_CAT.id,
      subcategoryId: PRIVATE_TUTORING_SUB.id,
    });
    assert.equal(crossVerified.category?.id, CREATIVE_CAT.id);
    assert.equal(crossVerified.subcategory, null);
  });

  it("asks for clarification instead of guessing when confidence is low / text is ambiguous", () => {
    const check = evaluateCategoryMismatchDeterministic({
      titleAr: "خدمة مميزة",
      titleEn: "",
      descriptionAr: "أقدم مساعدة جيدة وسريعة حسب الطلب للجميع.",
      descriptionEn: "",
      selectedCategoryId: CREATIVE_CAT.id,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });

    assert.equal(check.isMismatch, false);
    assert.equal(check.needsClarification, true);
    assert.ok(check.clarificationQuestion);
  });
});

describe("AI-02 — Description Refinement, Profile Improvement & Grounded Replies", () => {
  it("refines descriptions while keeping original text intact and never inventing credentials or prices", () => {
    const original = "أقدم دروس رياضيات للثانوية بأسلوب مبسط مع حل تمارين الاختبارات.";
    const res = buildDeterministicDescriptionRefinement({
      action: "clarify",
      targetLanguage: "ar",
      currentTitle: "دروس رياضيات",
      currentDescription: original,
      locale: "ar",
    });

    assert.equal(res.originalText, original);
    assert.ok(res.refinedText.includes("رياضيات"));
    assert.equal(res.refinedText.includes("دكتوراه"), false);
    assert.equal(res.refinedText.includes("ضمان 100%"), false);

    const titles = buildDeterministicDescriptionRefinement({
      action: "suggest_title",
      targetLanguage: "ar",
      currentTitle: "",
      currentDescription: original,
      locale: "ar",
    });
    assert.ok(titles.suggestedTitles.length >= 1);
  });

  it("identifies real missing profile fields without inventing degrees or experience years", () => {
    const res = buildDeterministicProfileImprovement({
      locale: "ar",
      displayName: "أحمد علي",
      primaryCategoryName: "الخدمات التعليمية",
      primarySpecialization: "تدريس الرياضيات",
      headlineAr: "",
      headlineEn: "",
      bioAr: "",
      bioEn: "",
      experienceSummary: "",
      yearsOfExperience: 0,
      skills: ["الرياضيات"],
      city: "تعز",
      area: "",
      qualificationsCount: 0,
    });

    assert.ok(res.missingFields.length >= 3);
    assert.ok(res.headlineAr?.includes("تدريس الرياضيات"));
    assert.equal(res.bioAr?.includes("10 سنوات"), false);
    assert.equal(res.bioAr?.includes("ماجستير"), false);
  });

  it("drafts customer replies strictly from real service facts and avoids fabricating prices or schedules", () => {
    // 1. Service with explicit hourly price & remote+in-person delivery
    const replyWithPrice = buildDeterministicGroundedReply({
      customerMessage: "هل تقدم دروساً عن بُعد؟ وكم سعر الساعة؟",
      locale: "ar",
      tone: "professional",
      service: {
        id: "svc-1",
        titleAr: "دروس خصوصية في الرياضيات للثانوية",
        titleEn: null,
        descriptionAr: "شرح منهج الرياضيات للثانوية",
        descriptionEn: null,
        pricingModel: "hourly",
        priceAmount: 4500,
        currencyCode: "YER",
        pricingUnit: "ساعة",
        deliveryType: "both",
        city: "تعز",
        area: "مديرية القاهرة",
        providerDisplayName: "أ. سالم",
      },
    });

    assert.ok(replyWithPrice.suggestedReply.includes("عن بُعد"));
    assert.ok(replyWithPrice.suggestedReply.includes("4,500") || replyWithPrice.suggestedReply.includes("٤٬٥٠٠"));
    assert.ok(replyWithPrice.usedFacts.length >= 2);

    // 2. Custom-quote service with schedule question -> must NOT invent a price or appointment time
    const replyCustomQuote = buildDeterministicGroundedReply({
      customerMessage: "كم السعر وهل أنت متاح غداً الساعة 5 مساءً؟",
      locale: "ar",
      tone: "professional",
      service: {
        id: "svc-2",
        titleAr: "تصميم شعار وهوية بصرية",
        titleEn: null,
        descriptionAr: "تصميم هوية متكاملة",
        descriptionEn: null,
        pricingModel: "custom_quote",
        priceAmount: null,
        currencyCode: "YER",
        pricingUnit: null,
        deliveryType: "remote",
        city: null,
        area: null,
        providerDisplayName: "منى للتصميم",
      },
    });

    assert.equal(/\b\d{3,}\b/.test(replyCustomQuote.suggestedReply), false);
    assert.ok(replyCustomQuote.missingDetailsNote);
  });
});
