import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
} from "@/features/categories/constants";
import { assembleCategoriesWithSubcategories } from "@/features/categories/utils";
import {
  createInitialConversationContext,
  reconcileConversationContext,
} from "@/features/ai/customer/context-manager";
import {
  decideNextCustomerDialogStep,
  extractAndMergeCustomerSlots,
} from "@/features/ai/customer/dialog-engine";
import { classifyCustomerIntentDeterministic } from "@/features/ai/customer/intent-detector";
import { buildDeterministicGeneralOrProblemReply } from "@/features/ai/customer/response-generator";
import { EMPTY_CUSTOMER_SLOTS } from "@/features/ai/customer/schemas";
import { buildServiceSearchCriteria } from "@/features/ai/customer/search-criteria";
import {
  buildRecommendationCriteriaFingerprint,
  rankRecommendationCandidates,
} from "@/features/ai/recommendations/scoring";
import type { RecommendationCandidate } from "@/features/ai/recommendations/types";

const REAL_CATEGORIES = assembleCategoriesWithSubcategories(
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
  { activeOnly: true },
);

/**
 * Mixed-discipline candidate pool mirroring real edge cases in Dalilak's catalog
 * (including a mis-categorized logo designer under technical-services and a
 * mis-categorized web developer under educational-services).
 */
const MIXED_CATALOG_CANDIDATES: RecommendationCandidate[] = [
  {
    serviceId: "svc-math-tutor",
    serviceSlug: "math-tutor",
    titleAr: "دروس خصوصية في الرياضيات والفيزياء للثانوية والجامعة",
    titleEn: "Private Math & Physics Tutoring",
    descriptionAr: "دروس خصوصية متخصصة في الرياضيات والفيزياء لطلاب الثانوية.",
    descriptionEn: "High school math and physics tutoring.",
    categoryId: "cat-edu",
    categorySlug: "educational-services",
    categoryNameAr: "الخدمات التعليمية",
    categoryNameEn: "Educational Services",
    subcategoryId: "sub-tutor",
    subcategorySlug: "private-tutoring",
    subcategoryNameAr: "الدروس الخصوصية",
    subcategoryNameEn: "Private Tutoring",
    pricingModel: "hourly",
    priceAmount: 6000,
    currencyCode: "YER",
    pricingUnit: "ساعة",
    deliveryType: "both",
    city: "صنعاء",
    area: "السبعين",
    coverImageUrl: null,
    averageRating: 4.8,
    reviewCount: 6,
    provider: {
      id: "prov-sami",
      slug: "sami-math",
      displayName: "أ. سامي العبسي",
      avatarUrl: null,
      headlineAr: "مدرس رياضيات وفيزياء",
      headlineEn: "Math & Physics Tutor",
      bioAr: "خبرة في تدريس الرياضيات للثانوية.",
      bioEn: null,
      primaryCategoryId: "cat-edu",
      primarySpecialization: "الرياضيات والفيزياء",
      skills: ["الرياضيات الجامعية", "الفيزياء", "الإعداد للاختبارات"],
      yearsOfExperience: 6,
      experienceSummary: "تدريس ثانوي وجامعي",
      city: "صنعاء",
      area: "السبعين",
      deliveryPreference: "both",
      verificationStatus: "verified",
      isVerified: true,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 2,
      serviceCompletedRequests: 1,
      serviceRecentRequests30d: 2,
      providerTotalRequests: 3,
      providerCompletedRequests: 2,
      providerRecentRequests30d: 2,
      qualificationsCount: 2,
      portfolioCount: 1,
    },
  },
  {
    serviceId: "svc-english-course-same-provider",
    serviceSlug: "english-course-sami",
    titleAr: "دورة مكثفة في مهارات اللغة الإنجليزية للدراسة والأعمال",
    titleEn: "Intensive English Course for Study & Workplace",
    descriptionAr: "دورة لغة إنجليزية للمحادثة والكتابة الأكاديمية والعمل.",
    descriptionEn: "Intensive English course for workplace and study.",
    categoryId: "cat-edu",
    categorySlug: "educational-services",
    categoryNameAr: "الخدمات التعليمية",
    categoryNameEn: "Educational Services",
    subcategoryId: "sub-courses",
    subcategorySlug: "educational-courses",
    subcategoryNameAr: "الدورات التعليمية",
    subcategoryNameEn: "Educational Courses",
    pricingModel: "fixed",
    priceAmount: 35000,
    currencyCode: "YER",
    pricingUnit: "دورة",
    deliveryType: "remote",
    city: "صنعاء",
    area: "السبعين",
    coverImageUrl: null,
    averageRating: 4.8,
    reviewCount: 6,
    provider: {
      id: "prov-sami",
      slug: "sami-math",
      displayName: "أ. سامي العبسي",
      avatarUrl: null,
      headlineAr: "مدرس رياضيات وفيزياء وإنجليزي",
      headlineEn: "Math, Physics & English Tutor",
      bioAr: "خبرة في تدريس الرياضيات والفيزياء واللغة الإنجليزية.",
      bioEn: null,
      primaryCategoryId: "cat-edu",
      primarySpecialization: "الرياضيات والفيزياء واللغة الإنجليزية",
      skills: ["الرياضيات الجامعية", "الفيزياء", "مهارات اللغة الإنجليزية"],
      yearsOfExperience: 6,
      experienceSummary: "تدريس ثانوي وجامعي",
      city: "صنعاء",
      area: "السبعين",
      deliveryPreference: "both",
      verificationStatus: "verified",
      isVerified: true,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 1,
      serviceCompletedRequests: 1,
      serviceRecentRequests30d: 1,
      providerTotalRequests: 3,
      providerCompletedRequests: 2,
      providerRecentRequests30d: 2,
      qualificationsCount: 2,
      portfolioCount: 1,
    },
  },
  {
    serviceId: "svc-nextjs-dev",
    serviceSlug: "nextjs-dev",
    titleAr: "تطوير مواقع تعريفية ومتاجر إلكترونية متجاوبة للشركات",
    titleEn: "Responsive Business Websites & E-Commerce Development",
    descriptionAr: "تطوير مواقع وتطبيقات ويب حديثة باستخدام React وNext.js وقواعد البيانات.",
    descriptionEn: "Modern web apps with React, Next.js, and databases.",
    categoryId: "cat-tech",
    categorySlug: "technical-services",
    categoryNameAr: "الخدمات التقنية",
    categoryNameEn: "Technical Services",
    subcategoryId: "sub-web",
    subcategorySlug: "website-development",
    subcategoryNameAr: "تطوير المواقع",
    subcategoryNameEn: "Website Development",
    pricingModel: "fixed",
    priceAmount: 180000,
    currencyCode: "YER",
    pricingUnit: "مشروع",
    deliveryType: "remote",
    city: "عدن",
    area: "خور مكسر",
    coverImageUrl: null,
    averageRating: 4.9,
    reviewCount: 8,
    provider: {
      id: "prov-tariq",
      slug: "tariq-dev",
      displayName: "م. طارق باوزير",
      avatarUrl: null,
      headlineAr: "مطور مواقع وتطبيقات",
      headlineEn: "Full-Stack Developer",
      bioAr: "تطوير تطبيقات React وNext.js وقواعد بيانات PostgreSQL.",
      bioEn: null,
      primaryCategoryId: "cat-tech",
      primarySpecialization: "تطوير المواقع وتطبيقات الجوال",
      skills: ["تطوير المواقع", "React و Next.js", "قواعد البيانات", "تطبيقات الجوال"],
      yearsOfExperience: 7,
      experienceSummary: "تطوير أنظمة ويب متكاملة",
      city: "عدن",
      area: "خور مكسر",
      deliveryPreference: "remote",
      verificationStatus: "verified",
      isVerified: true,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 4,
      serviceCompletedRequests: 3,
      serviceRecentRequests30d: 3,
      providerTotalRequests: 5,
      providerCompletedRequests: 4,
      providerRecentRequests30d: 3,
      qualificationsCount: 2,
      portfolioCount: 2,
    },
  },
  {
    serviceId: "svc-miscategorized-logo-designer",
    serviceSlug: "logo-designer-in-tech",
    titleAr: "تصميم Logo او عروض تقديميه او مواقع",
    titleEn: "Logo and Presentation Design",
    descriptionAr: "تصميم شعارات وهويات بصرية وعروض باوربوينت.",
    descriptionEn: "Logo and slide design.",
    categoryId: "cat-tech",
    categorySlug: "technical-services",
    categoryNameAr: "الخدمات التقنية",
    categoryNameEn: "Technical Services",
    subcategoryId: null,
    subcategorySlug: null,
    subcategoryNameAr: null,
    subcategoryNameEn: null,
    pricingModel: "fixed",
    priceAmount: 10000,
    currencyCode: "YER",
    pricingUnit: "مشروع",
    deliveryType: "remote",
    city: "تعز",
    area: null,
    coverImageUrl: null,
    averageRating: null,
    reviewCount: 0,
    provider: {
      id: "prov-logo-designer",
      slug: "designer-logo",
      displayName: "Designer",
      avatarUrl: null,
      headlineAr: "خبير تصميم",
      headlineEn: "Design Expert",
      bioAr: "تصميم الشعارات والعروض التقديمية.",
      bioEn: null,
      primaryCategoryId: "cat-tech",
      primarySpecialization: "خبير تصميم",
      skills: ["التصميم"],
      yearsOfExperience: 2,
      experienceSummary: "تصميم جرافيك",
      city: "تعز",
      area: null,
      deliveryPreference: "remote",
      verificationStatus: "unverified",
      isVerified: false,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 0,
      serviceCompletedRequests: 0,
      serviceRecentRequests30d: 0,
      providerTotalRequests: 0,
      providerCompletedRequests: 0,
      providerRecentRequests30d: 0,
      qualificationsCount: 0,
      portfolioCount: 0,
    },
  },
  {
    serviceId: "svc-miscategorized-webdev-in-edu",
    serviceSlug: "webdev-in-edu",
    titleAr: "تطوير تطبيقات ومواقع الويب",
    titleEn: null,
    descriptionAr: "برمجة وتطوير مواقع وتطبيقات الويب.",
    descriptionEn: null,
    categoryId: "cat-edu",
    categorySlug: "educational-services",
    categoryNameAr: "الخدمات التعليمية",
    categoryNameEn: "Educational Services",
    subcategoryId: null,
    subcategorySlug: null,
    subcategoryNameAr: null,
    subcategoryNameEn: null,
    pricingModel: "fixed",
    priceAmount: 50000,
    currencyCode: "YER",
    pricingUnit: "مشروع",
    deliveryType: "remote",
    city: "تعز",
    area: null,
    coverImageUrl: null,
    averageRating: null,
    reviewCount: 0,
    provider: {
      id: "prov-mohanad-dev",
      slug: "mohanad-dev",
      displayName: "Mohanad Al-Redwani",
      avatarUrl: null,
      headlineAr: "مبرمج",
      headlineEn: null,
      bioAr: "مبرمج تطبيقات ويب.",
      bioEn: null,
      primaryCategoryId: "cat-edu",
      primarySpecialization: "مبرمج",
      skills: ["العمل الجماعي"],
      yearsOfExperience: 3,
      experienceSummary: "برمجة",
      city: "تعز",
      area: null,
      deliveryPreference: "remote",
      verificationStatus: "unverified",
      isVerified: false,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 0,
      serviceCompletedRequests: 0,
      serviceRecentRequests30d: 0,
      providerTotalRequests: 0,
      providerCompletedRequests: 0,
      providerRecentRequests30d: 0,
      qualificationsCount: 0,
      portfolioCount: 0,
    },
  },
  {
    serviceId: "svc-accounting",
    serviceSlug: "accounting-sme",
    titleAr: "إعداد القوائم المالية وتنظيم الحسابات للمشاريع الصغيرة",
    titleEn: "SME Bookkeeping & Monthly Financial Statements",
    descriptionAr: "محاسبة مالية وتنظيم حسابات وجداول إكسل.",
    descriptionEn: "Financial accounting and Excel.",
    categoryId: "cat-prof",
    categorySlug: "professional-services",
    categoryNameAr: "الخدمات المهنية",
    categoryNameEn: "Professional Services",
    subcategoryId: "sub-acc",
    subcategorySlug: "accounting",
    subcategoryNameAr: "المحاسبة",
    subcategoryNameEn: "Accounting",
    pricingModel: "fixed",
    priceAmount: 65000,
    currencyCode: "YER",
    pricingUnit: "مشروع",
    deliveryType: "both",
    city: "إب",
    area: null,
    coverImageUrl: null,
    averageRating: 4.5,
    reviewCount: 3,
    provider: {
      id: "prov-khalid",
      slug: "khalid-acc",
      displayName: "خالد المخلافي",
      avatarUrl: null,
      headlineAr: "محاسب ومترجم",
      headlineEn: "Accountant & Translator",
      bioAr: "محاسبة مالية وإعداد قوائم مالية.",
      bioEn: null,
      primaryCategoryId: "cat-prof",
      primarySpecialization: "المحاسبة المالية",
      skills: ["المحاسبة المالية", "إعداد القوائم المالية"],
      yearsOfExperience: 5,
      experienceSummary: "محاسبة",
      city: "إب",
      area: null,
      deliveryPreference: "both",
      verificationStatus: "verified",
      isVerified: true,
      isAvailable: true,
    },
    demand: {
      serviceTotalRequests: 1,
      serviceCompletedRequests: 1,
      serviceRecentRequests30d: 1,
      providerTotalRequests: 1,
      providerCompletedRequests: 1,
      providerRecentRequests30d: 1,
      qualificationsCount: 1,
      portfolioCount: 0,
    },
  },
];

describe("AI-03 — Customer Assistant Progressive Conversation Flow (Scenario 3)", () => {
  it("guides in-person tutoring one question at a time: delivery -> city -> subject/stage -> readyToSearch", () => {
    const slots1 = extractAndMergeCustomerSlots({
      message: "أريد مدرس خصوصي.",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step1 = decideNextCustomerDialogStep({ slots: slots1, locale: "ar" });
    assert.equal(step1.readyToSearch, false);
    assert.equal(step1.nextQuestionSlot, "deliveryType");
    assert.ok(step1.quickOptions.length >= 2);

    const slots2 = extractAndMergeCustomerSlots({
      message: "حضوري.",
      previousSlots: slots1,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step1.nextQuestionSlot,
    });
    const step2 = decideNextCustomerDialogStep({ slots: slots2, locale: "ar" });
    assert.equal(slots2.deliveryType, "in_person");
    assert.equal(step2.readyToSearch, false);
    assert.equal(step2.nextQuestionSlot, "city");

    const slots3 = extractAndMergeCustomerSlots({
      message: "تعز.",
      previousSlots: slots2,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step2.nextQuestionSlot,
    });
    const step3 = decideNextCustomerDialogStep({ slots: slots3, locale: "ar" });
    assert.equal(slots3.city, "تعز");
    assert.equal(slots3.deliveryType, "in_person");
    assert.equal(step3.readyToSearch, false);
    assert.equal(step3.nextQuestionSlot, "subjectOrSpecialty");

    const slots4 = extractAndMergeCustomerSlots({
      message: "رياضيات للثانوية.",
      previousSlots: slots3,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step3.nextQuestionSlot,
    });
    const step4 = decideNextCustomerDialogStep({ slots: slots4, locale: "ar" });
    assert.equal(slots4.city, "تعز");
    assert.equal(slots4.deliveryType, "in_person");
    assert.ok(slots4.subjectOrSpecialty?.includes("رياضيات"));
    assert.equal(step4.readyToSearch, true);
    assert.equal(step4.nextQuestionSlot, null);
  });

  it("SKIPS asking for governorate/city when customer selects remote tutoring", () => {
    const slots1 = extractAndMergeCustomerSlots({
      message: "أريد مدرس خصوصي عن بُعد.",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step1 = decideNextCustomerDialogStep({ slots: slots1, locale: "ar" });
    assert.equal(slots1.deliveryType, "remote");
    assert.equal(slots1.city, null);
    assert.equal(step1.nextQuestionSlot, "subjectOrSpecialty");

    const slots2 = extractAndMergeCustomerSlots({
      message: "رياضيات للثانوية",
      previousSlots: slots1,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step1.nextQuestionSlot,
    });
    const step2 = decideNextCustomerDialogStep({ slots: slots2, locale: "ar" });
    assert.equal(step2.readyToSearch, true);
    assert.equal(slots2.city, null);
  });

  it("starts searching immediately without redundant questions when customer supplies complete info in one message", () => {
    const slots = extractAndMergeCustomerSlots({
      message: "أريد مدرس رياضيات للثانوية حضوري في صنعاء بميزانية 10000 ريال",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step = decideNextCustomerDialogStep({ slots, locale: "ar" });

    assert.equal(slots.categorySlug, "educational-services");
    assert.equal(slots.deliveryType, "in_person");
    assert.equal(slots.city, "صنعاء");
    assert.equal(slots.maxBudget, 10000);
    assert.ok(slots.subjectOrSpecialty?.includes("رياضيات"));
    assert.equal(step.readyToSearch, true);
  });

  it("understands compound natural requests like house blueprint drawing and home electrical repair", () => {
    const archSlots = extractAndMergeCustomerSlots({
      message: "أريد شخصاً يرسم لي مخطط بيت",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    assert.ok(archSlots.keywords.some((k) => k.includes("معماري")));

    const elecSlots = extractAndMergeCustomerSlots({
      message: "أريد أحد يصلح لي مشكلة الكهرباء في المنزل",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    assert.equal(elecSlots.deliveryType, "in_person");
    assert.equal(elecSlots.requiresPhysicalLocation, true);
    assert.ok(elecSlots.keywords.some((k) => k.includes("كهربائي")));
    const elecStep = decideNextCustomerDialogStep({ slots: elecSlots, locale: "ar" });
    assert.equal(elecStep.nextQuestionSlot, "city");
  });
});

describe("AI Rebuild — Mandatory Scenarios 1, 2, 4, 5 & 6 (Intent, Topic Shift, Isolation & Zero Hallucination)", () => {
  it("Scenario 1: switches smoothly from programming problem -> login issue -> math tutor with ZERO stale leakage", () => {
    const ctx0 = createInitialConversationContext("sess-scenario-1");

    // Turn 1: "عندي مشكلة في البرمجة" -> PROBLEM_SOLVING, NO service search!
    const intent1 = classifyCustomerIntentDeterministic({
      message: "عندي مشكلة في البرمجة",
      previousContext: ctx0,
      locale: "ar",
    });
    assert.equal(intent1.intent, "PROBLEM_SOLVING");
    assert.equal(intent1.wantsServiceSearch, false);

    const rec1 = reconcileConversationContext({
      previousContext: ctx0,
      analysis: intent1,
      message: "عندي مشكلة في البرمجة",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    assert.equal(rec1.shouldRouteToServiceSearch, false);
    assert.equal(rec1.nextContext.activeMode, "problem_solving");
    assert.equal(rec1.nextContext.activeSlots.categorySlug, null);

    const reply1 = buildDeterministicGeneralOrProblemReply({
      message: "عندي مشكلة في البرمجة",
      analysis: intent1,
      context: rec1.nextContext,
      locale: "ar",
    });
    assert.ok(reply1.reply.length > 40);

    // Turn 2: "مشكلة في تسجيل الدخول باستخدام Supabase" -> stays PROBLEM_SOLVING, gives real Supabase auth steps!
    const intent2 = classifyCustomerIntentDeterministic({
      message: "مشكلة في تسجيل الدخول باستخدام Supabase",
      previousContext: rec1.nextContext,
      locale: "ar",
    });
    assert.equal(intent2.intent, "PROBLEM_SOLVING");
    assert.equal(intent2.wantsServiceSearch, false);

    const rec2 = reconcileConversationContext({
      previousContext: rec1.nextContext,
      analysis: intent2,
      message: "مشكلة في تسجيل الدخول باستخدام Supabase",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    assert.equal(rec2.shouldRouteToServiceSearch, false);
    const reply2 = buildDeterministicGeneralOrProblemReply({
      message: "مشكلة في تسجيل الدخول باستخدام Supabase",
      analysis: intent2,
      context: rec2.nextContext,
      locale: "ar",
    });
    assert.ok(reply2.reply.includes("Supabase"));
    assert.notEqual(reply2.reply, reply1.reply);

    // Turn 3: "أريد مدرس رياضيات" -> TOPIC SHIFT to SERVICE_DISCOVERY (math tutor ONLY!)
    const intent3 = classifyCustomerIntentDeterministic({
      message: "أريد مدرس رياضيات",
      previousContext: rec2.nextContext,
      locale: "ar",
    });
    assert.equal(intent3.intent, "SERVICE_DISCOVERY");
    assert.equal(intent3.wantsServiceSearch, true);
    assert.equal(intent3.isTopicChange, true);

    const rec3 = reconcileConversationContext({
      previousContext: rec2.nextContext,
      analysis: intent3,
      message: "أريد مدرس رياضيات",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    assert.equal(rec3.shouldRouteToServiceSearch, true);
    assert.equal(rec3.topicChanged, true);
    assert.equal(rec3.nextContext.activeSlots.categorySlug, "educational-services");
    assert.ok(rec3.nextContext.activeSlots.subjectOrSpecialty?.includes("رياضيات"));
    assert.equal(
      rec3.nextContext.activeSlots.keywords.some((k) => /supabase|login/i.test(k)),
      false,
      "Prior programming keywords must NEVER leak into math tutor search",
    );

    // Verify ranking returns ONLY the real math tutor (and excludes mis-categorized Mohanad web dev + logo designer!)
    const criteria = buildServiceSearchCriteria({
      ...rec3.nextContext.activeSlots,
      deliveryType: "remote",
    });
    const ranked = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria,
      locale: "ar",
    });
    assert.equal(ranked.matchStatus, "exact");
    assert.equal(ranked.items.length, 1);
    assert.equal(ranked.items[0]?.serviceId, "svc-math-tutor");
  });

  it("Scenario 2: answers general math/physics/tech/career/everyday questions directly with ZERO service search", () => {
    const ctx0 = createInitialConversationContext("sess-scenario-2");
    const generalQuestions = [
      { q: "اشرح لي قانون نيوتن الثاني", mustInclude: "F = m × a" },
      { q: "كيف أحسب مساحة المثلث؟", mustInclude: "القاعدة" },
      { q: "ما الفرق بين React وNext.js؟", mustInclude: "Next.js" },
      { q: "اشرح لي مفهوم API", mustInclude: "API" },
      { q: "كيف أكتب سيرة ذاتية؟", mustInclude: "PDF" },
      { q: "كيف أنظم وقتي؟", mustInclude: "بومودورو" },
      { q: "ما الفرق بين أنواع الطابعات؟", mustInclude: "الليزر" },
      { q: "أريد تعلم اللغة الإنجليزية", mustInclude: "الاستماع" },
    ];

    for (const item of generalQuestions) {
      const intent = classifyCustomerIntentDeterministic({
        message: item.q,
        previousContext: ctx0,
        locale: "ar",
      });
      assert.equal(
        intent.intent,
        "GENERAL_QUESTION",
        `Expected GENERAL_QUESTION for "${item.q}", got ${intent.intent}`,
      );
      assert.equal(intent.wantsServiceSearch, false);

      const answer = buildDeterministicGeneralOrProblemReply({
        message: item.q,
        analysis: intent,
        context: ctx0,
        locale: "ar",
      });
      assert.ok(
        answer.reply.includes(item.mustInclude),
        `Expected "${item.q}" reply to include "${item.mustInclude}"`,
      );
    }
  });

  it("Scenario 4: retains programming service context across follow-up ('أريد مبرمجاً' -> 'أستخدم Next.js') and excludes Logo Designer", () => {
    const ctx0 = createInitialConversationContext("sess-scenario-4");

    // Turn 1: "أريد مبرمجاً" -> SERVICE_DISCOVERY asking stack/project
    const intent1 = classifyCustomerIntentDeterministic({
      message: "أريد مبرمجاً",
      previousContext: ctx0,
      locale: "ar",
    });
    assert.equal(intent1.intent, "SERVICE_DISCOVERY");
    assert.equal(intent1.wantsServiceSearch, true);

    const rec1 = reconcileConversationContext({
      previousContext: ctx0,
      analysis: intent1,
      message: "أريد مبرمجاً",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const step1 = decideNextCustomerDialogStep({
      slots: rec1.nextContext.activeSlots,
      locale: "ar",
    });
    assert.equal(step1.readyToSearch, false);
    assert.equal(step1.nextQuestionSlot, "subjectOrSpecialty");

    const ctxAfterTurn1 = {
      ...rec1.nextContext,
      lastAskedSlot: step1.nextQuestionSlot,
    };

    // Turn 2: "أستخدم Next.js" -> FOLLOW_UP keeping programming context!
    const intent2 = classifyCustomerIntentDeterministic({
      message: "أستخدم Next.js",
      previousContext: ctxAfterTurn1,
      locale: "ar",
    });
    assert.equal(intent2.intent, "FOLLOW_UP");
    assert.equal(intent2.wantsServiceSearch, true);
    assert.equal(intent2.isTopicChange, false);

    const rec2 = reconcileConversationContext({
      previousContext: ctxAfterTurn1,
      analysis: intent2,
      message: "أستخدم Next.js",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const step2 = decideNextCustomerDialogStep({
      slots: rec2.nextContext.activeSlots,
      locale: "ar",
    });
    assert.equal(step2.readyToSearch, true);
    assert.ok(rec2.nextContext.activeSlots.keywords.includes("Next.js"));

    // Rank against mixed catalog -> Tariq (React & Next.js) is #1; Logo Designer is EXCLUDED!
    const criteria = buildServiceSearchCriteria(rec2.nextContext.activeSlots);
    const ranked = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria,
      locale: "ar",
    });
    assert.equal(ranked.matchStatus, "exact");
    assert.equal(ranked.items[0]?.serviceId, "svc-nextjs-dev");
    assert.equal(
      ranked.items.some((i) => i.serviceId === "svc-miscategorized-logo-designer"),
      false,
      "Logo designer must NEVER leak into Next.js developer results",
    );
    assert.equal(
      ranked.items.some((i) => i.serviceId === "svc-math-tutor"),
      false,
      "Math tutor must NEVER leak into Next.js developer results",
    );
  });

  it("Scenario 5: prevents duplicate/stale results in BOTH directions (programmers -> tutors AND tutors -> programmers)", () => {
    // Direction A: Programmers -> Math Tutors
    const ctx0 = createInitialConversationContext("sess-scenario-5a");
    const progIntent = classifyCustomerIntentDeterministic({
      message: "أحتاج مبرمجاً لتطوير موقع إلكتروني",
      previousContext: ctx0,
      locale: "ar",
    });
    const progRec = reconcileConversationContext({
      previousContext: ctx0,
      analysis: progIntent,
      message: "أحتاج مبرمجاً لتطوير موقع إلكتروني",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const progCriteria = buildServiceSearchCriteria(progRec.nextContext.activeSlots);
    const progFp = buildRecommendationCriteriaFingerprint(progCriteria);
    const progResults = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria: progCriteria,
      locale: "ar",
    });

    const ctxAfterProg = {
      ...progRec.nextContext,
      activeSearchId: "search-prog-1",
      activeSearchFingerprint: progFp,
    };

    const tutorIntent = classifyCustomerIntentDeterministic({
      message: "أريد مدرس رياضيات عن بُعد",
      previousContext: ctxAfterProg,
      locale: "ar",
    });
    assert.equal(tutorIntent.isTopicChange, true);
    const tutorRec = reconcileConversationContext({
      previousContext: ctxAfterProg,
      analysis: tutorIntent,
      message: "أريد مدرس رياضيات عن بُعد",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    assert.equal(tutorRec.clearPreviousResults, true);
    const tutorCriteria = buildServiceSearchCriteria(tutorRec.nextContext.activeSlots);
    const tutorFp = buildRecommendationCriteriaFingerprint(tutorCriteria);
    const tutorResults = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria: tutorCriteria,
      locale: "ar",
    });

    assert.notEqual(progFp, tutorFp);
    assert.ok(progResults.items.some((i) => i.serviceId === "svc-nextjs-dev"));
    assert.equal(progResults.items.some((i) => i.serviceId === "svc-math-tutor"), false);
    assert.equal(tutorResults.items.length, 1);
    assert.equal(tutorResults.items[0]?.serviceId, "svc-math-tutor");

    // Direction B (Reverse): Math Tutors -> Programmers
    const ctxRev0 = createInitialConversationContext("sess-scenario-5b");
    const revTutorIntent = classifyCustomerIntentDeterministic({
      message: "أريد مدرس رياضيات عن بُعد",
      previousContext: ctxRev0,
      locale: "ar",
    });
    const revTutorRec = reconcileConversationContext({
      previousContext: ctxRev0,
      analysis: revTutorIntent,
      message: "أريد مدرس رياضيات عن بُعد",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const ctxAfterRevTutor = {
      ...revTutorRec.nextContext,
      activeSearchId: "search-tutor-1",
    };

    const revProgIntent = classifyCustomerIntentDeterministic({
      message: "أحتاج مبرمجاً لتطوير موقع إلكتروني",
      previousContext: ctxAfterRevTutor,
      locale: "ar",
    });
    assert.equal(revProgIntent.isTopicChange, true);
    const revProgRec = reconcileConversationContext({
      previousContext: ctxAfterRevTutor,
      analysis: revProgIntent,
      message: "أحتاج مبرمجاً لتطوير موقع إلكتروني",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    assert.equal(revProgRec.clearPreviousResults, true);
    assert.equal(revProgRec.nextContext.activeSlots.categorySlug, "technical-services");
    assert.equal(
      revProgRec.nextContext.activeSlots.keywords.some((k) => k.includes("رياضيات")),
      false,
      "Math tutor keywords must NEVER leak into reversed programmer search",
    );
    const revProgResults = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria: buildServiceSearchCriteria(revProgRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.ok(revProgResults.items.some((i) => i.serviceId === "svc-nextjs-dev"));
    assert.equal(revProgResults.items.some((i) => i.serviceId === "svc-math-tutor"), false);
  });

  it("Scenario 6: returns honest no_results with ZERO unrelated providers when requested service does not exist in DB", () => {
    const ctx0 = createInitialConversationContext("sess-scenario-6");
    const elecIntent = classifyCustomerIntentDeterministic({
      message: "أحتاج كهربائياً في تعز",
      previousContext: ctx0,
      locale: "ar",
    });
    assert.equal(elecIntent.intent, "SERVICE_DISCOVERY");

    const elecRec = reconcileConversationContext({
      previousContext: ctx0,
      analysis: elecIntent,
      message: "أحتاج كهربائياً في تعز",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const elecCriteria = buildServiceSearchCriteria(elecRec.nextContext.activeSlots);
    const ranked = rankRecommendationCandidates({
      candidates: MIXED_CATALOG_CANDIDATES,
      criteria: elecCriteria,
      locale: "ar",
    });

    assert.equal(ranked.matchStatus, "no_results");
    assert.equal(ranked.items.length, 0);
    assert.ok(ranked.notice);
  });

  it("QA Regression Guard: prevents aircraft-mechanic -> accounting leak, logo -> photography/architecture leak, and web -> mobile-only leak", () => {
    const extendedCatalog: RecommendationCandidate[] = [
      ...MIXED_CATALOG_CANDIDATES,
      {
        ...MIXED_CATALOG_CANDIDATES[1]!,
        serviceId: "svc-flutter-only",
        serviceSlug: "flutter-only",
        titleAr: "تطوير تطبيقات Flutter للأندرويد والآيفون",
        descriptionAr: "تطوير تطبيقات جوال باستخدام Flutter وDart.",
        subcategoryId: "sub-mobile",
        subcategorySlug: "mobile-application-development",
        subcategoryNameAr: "تطوير تطبيقات الجوال",
      },
      {
        ...MIXED_CATALOG_CANDIDATES[2]!,
        serviceId: "svc-reem-logo",
        serviceSlug: "reem-logo",
        titleAr: "تصميم هوية بصرية وشعار احترافي للعلامات التجارية",
        descriptionAr: "تصميم شعارات وهوية بصرية متكاملة.",
        categorySlug: "creative-services",
        subcategorySlug: "graphic-design",
      },
      {
        ...MIXED_CATALOG_CANDIDATES[2]!,
        serviceId: "svc-reem-photo",
        serviceSlug: "reem-photo",
        titleAr: "تصوير فوتوغرافي احترافي للمنتجات والفعاليات",
        descriptionAr: "تصوير منتجات احترافي.",
        categorySlug: "creative-services",
        subcategorySlug: "photography",
        provider: {
          ...MIXED_CATALOG_CANDIDATES[2]!.provider,
          skills: ["الهوية البصرية", "التصميم الجرافيكي", "تصوير المنتجات"],
        },
      },
      {
        ...MIXED_CATALOG_CANDIDATES[2]!,
        serviceId: "svc-ali-arch",
        serviceSlug: "ali-arch",
        titleAr: "التصميم المعماري ورسم مخططات المنازل",
        descriptionAr: "مهندس معماري لتصميم مخطط بيت.",
        categorySlug: "creative-services",
        subcategorySlug: null,
      },
    ];

    // 1. Aircraft engine repair -> 0 results (never returns accountants!)
    const ctx0 = createInitialConversationContext("qa-reg-1");
    const planeIntent = classifyCustomerIntentDeterministic({
      message: "أريد متخصصاً في إصلاح محركات الطائرات في محافظة غير مدعومة.",
      previousContext: ctx0,
      locale: "ar",
    });
    const planeRec = reconcileConversationContext({
      previousContext: ctx0,
      analysis: planeIntent,
      message: "أريد متخصصاً في إصلاح محركات الطائرات في محافظة غير مدعومة.",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const planeRanked = rankRecommendationCandidates({
      candidates: extendedCatalog,
      criteria: buildServiceSearchCriteria(planeRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.equal(planeRanked.matchStatus, "no_results");
    assert.equal(planeRanked.items.length, 0);

    // 2. Logo designer -> excludes photography and architecture!
    const logoIntent = classifyCustomerIntentDeterministic({
      message: "أحتاج مصمماً لتصميم شعار لمشروعي.",
      previousContext: ctx0,
      locale: "ar",
    });
    const logoRec = reconcileConversationContext({
      previousContext: ctx0,
      analysis: logoIntent,
      message: "أحتاج مصمماً لتصميم شعار لمشروعي.",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const logoRanked = rankRecommendationCandidates({
      candidates: extendedCatalog,
      criteria: buildServiceSearchCriteria(logoRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.ok(logoRanked.items.some((i) => i.serviceId === "svc-reem-logo"));
    assert.equal(logoRanked.items.some((i) => i.serviceId === "svc-reem-photo"), false);
    assert.equal(logoRanked.items.some((i) => i.serviceId === "svc-ali-arch"), false);

    // 3. Web developer -> excludes Flutter-only mobile app service!
    const webIntent = classifyCustomerIntentDeterministic({
      message: "أريد مبرمجاً لتطوير موقع إلكتروني.",
      previousContext: ctx0,
      locale: "ar",
    });
    const webRec = reconcileConversationContext({
      previousContext: ctx0,
      analysis: webIntent,
      message: "أريد مبرمجاً لتطوير موقع إلكتروني.",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const webRanked = rankRecommendationCandidates({
      candidates: extendedCatalog,
      criteria: buildServiceSearchCriteria(webRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.ok(webRanked.items.some((i) => i.serviceId === "svc-nextjs-dev"));
    assert.equal(webRanked.items.some((i) => i.serviceId === "svc-flutter-only"), false);
  });

  it("QA Regression Guard: handles Phase 6 7-turn topic switching and Phase 7 colloquial clarifications accurately", () => {
    // Phase 6 full 7-turn context switching
    let ctx = createInitialConversationContext("qa-reg-p6");
    const runTurn = (msg: string) => {
      const intent = classifyCustomerIntentDeterministic({
        message: msg,
        previousContext: ctx,
        locale: "ar",
      });
      const rec = reconcileConversationContext({
        previousContext: ctx,
        analysis: intent,
        message: msg,
        categories: REAL_CATEGORIES,
        locale: "ar",
        action: "message",
      });
      ctx = rec.nextContext;
      return { intent, rec };
    };

    const t1 = runTurn("أريد مبرمجاً يساعدني في تطوير موقع.");
    assert.equal(t1.intent.intent, "SERVICE_DISCOVERY");
    ctx = { ...ctx, activeSearchId: "s-web-1" };

    const t2 = runTurn("في الحقيقة عندي مشكلة في تسجيل الدخول باستخدام Supabase.");
    assert.equal(t2.intent.intent, "PROBLEM_SOLVING");
    assert.equal(t2.rec.shouldRouteToServiceSearch, false);
    const t2Reply = buildDeterministicGeneralOrProblemReply({
      message: "في الحقيقة عندي مشكلة في تسجيل الدخول باستخدام Supabase.",
      analysis: t2.intent,
      context: ctx,
      locale: "ar",
    });
    assert.ok(t2Reply.reply.includes("Supabase"));

    const t3 = runTurn("كيف أستطيع إصلاح هذه المشكلة؟");
    assert.equal(t3.rec.shouldRouteToServiceSearch, false);
    const t3Reply = buildDeterministicGeneralOrProblemReply({
      message: "كيف أستطيع إصلاح هذه المشكلة؟",
      analysis: t3.intent,
      context: ctx,
      locale: "ar",
    });
    assert.ok(t3Reply.reply.includes("Supabase"));
    assert.notEqual(
      t3Reply.reply,
      t2Reply.reply,
      "Phase 6 Turn 3 follow-up must advance troubleshooting instead of repeating Turn 2 verbatim",
    );
    assert.ok(t3Reply.reply.includes("email_not_confirmed"));

    const t4 = runTurn("اترك هذا الموضوع، أريد مدرس رياضيات للثانوية.");
    assert.equal(t4.intent.intent, "SERVICE_DISCOVERY");
    assert.equal(t4.rec.topicChanged, true);

    const t5 = runTurn("أفضّل أن يكون حضورياً في تعز.");
    assert.equal(t5.intent.intent, "FOLLOW_UP");
    assert.equal(ctx.activeSlots.deliveryType, "in_person");
    assert.equal(ctx.activeSlots.city, "تعز");

    const t6 = runTurn("ما قانون نيوتن الثاني؟");
    assert.equal(t6.intent.intent, "GENERAL_QUESTION");
    assert.equal(t6.rec.shouldRouteToServiceSearch, false);

    const t7 = runTurn("أريد الآن مهندساً معمارياً.");
    assert.equal(t7.intent.intent, "SERVICE_DISCOVERY");
    assert.equal(t7.rec.shouldRouteToServiceSearch, true);
    assert.ok(ctx.activeSlots.keywords.some((k) => k.includes("معماري")));

    // Phase 7 ambiguous & Yemeni colloquial clarifications
    const emptyCtx = createInitialConversationContext("qa-reg-p7");
    for (const amb of [
      "اشتي واحد يفهم في الكمبيوتر.",
      "عندي مشروع وأحتاج أحد يصممه لي.",
      "من أفضل واحد عندكم؟",
      "أحتاج مساعدة في شيء تقني.",
      "أريد خدمة مناسبة لميزانيتي.",
    ]) {
      const aIntent = classifyCustomerIntentDeterministic({
        message: amb,
        previousContext: emptyCtx,
        locale: "ar",
      });
      assert.equal(
        aIntent.intent,
        "CLARIFICATION",
        `Expected CLARIFICATION for "${amb}", got ${aIntent.intent}`,
      );
      assert.equal(aIntent.wantsServiceSearch, false);
    }

    // Phase 4 UI/UX design improvement is NOT hijacked by login troubleshooting
    const uiIntent = classifyCustomerIntentDeterministic({
      message: "أريد تحسين تصميم صفحة تسجيل الدخول في موقعي.",
      previousContext: emptyCtx,
      locale: "ar",
    });
    assert.equal(uiIntent.intent, "PROBLEM_SOLVING");
    const uiReply = buildDeterministicGeneralOrProblemReply({
      message: "أريد تحسين تصميم صفحة تسجيل الدخول في موقعي.",
      analysis: uiIntent,
      context: emptyCtx,
      locale: "ar",
    });
    assert.ok(uiReply.reply.includes("UI/UX"));
  });

  it("QA Regression Guard (AI-TEST-036): rejects single-token homonym matches like 'محركات البحث' (SEO) when searching 'محركات الطائرات'", () => {
    const seoWebCandidate: RecommendationCandidate = {
      ...MIXED_CATALOG_CANDIDATES[2]!,
      serviceId: "svc-web-with-seo-word",
      descriptionAr:
        "تصميم وتطوير مواقع احترافية مع تحسين محركات البحث SEO وتجربة مستخدم سريعة.",
    };
    const autoEngineCandidate: RecommendationCandidate = {
      ...MIXED_CATALOG_CANDIDATES[5]!,
      serviceId: "svc-car-engine",
      titleAr: "صيانة محركات السيارات",
      descriptionAr: "فحص وصيانة محركات السيارات الحديثة.",
      subcategorySlug: null,
      subcategoryNameAr: null,
    };

    const emptyCtx = createInitialConversationContext("qa-reg-036");
    const msg = "أريد متخصصاً في إصلاح محركات الطائرات في محافظة غير مدعومة.";
    const intent = classifyCustomerIntentDeterministic({
      message: msg,
      previousContext: emptyCtx,
      locale: "ar",
    });
    const rec = reconcileConversationContext({
      previousContext: emptyCtx,
      analysis: intent,
      message: msg,
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const ranked = rankRecommendationCandidates({
      candidates: [...MIXED_CATALOG_CANDIDATES, seoWebCandidate, autoEngineCandidate],
      criteria: buildServiceSearchCriteria(rec.nextContext.activeSlots),
      locale: "ar",
    });

    assert.equal(ranked.matchStatus, "no_results");
    assert.equal(ranked.items.length, 0);
  });

  it("QA Regression Guard (AI-TEST-055 & 056): keeps English tutoring strictly English-only and Flutter/Mobile free of generic Web-apps", () => {
    const bilingualWebCandidate: RecommendationCandidate = {
      ...MIXED_CATALOG_CANDIDATES[2]!,
      serviceId: "svc-bilingual-web",
      descriptionAr: "تطوير مواقع إلكترونية سريعة باللغتين العربية والإنجليزية.",
    };
    const catalog = [...MIXED_CATALOG_CANDIDATES, bilingualWebCandidate];
    const emptyCtx = createInitialConversationContext("qa-reg-055-056");

    // 1. English tutor -> MUST return ONLY the English course (NO Math tutoring, NO bilingual Website Dev!)
    const engIntent = classifyCustomerIntentDeterministic({
      message: "أريد مدرس لغة إنجليزية عن بُعد.",
      previousContext: emptyCtx,
      locale: "ar",
    });
    const engRec = reconcileConversationContext({
      previousContext: emptyCtx,
      analysis: engIntent,
      message: "أريد مدرس لغة إنجليزية عن بُعد.",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const engRanked = rankRecommendationCandidates({
      candidates: catalog,
      criteria: buildServiceSearchCriteria(engRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.deepEqual(
      engRanked.items.map((i) => i.serviceId),
      ["svc-english-course-same-provider"],
    );

    // 2. Flutter / Mobile developer -> MUST NOT match generic "تطوير تطبيقات ومواقع الويب"!
    const mobIntent = classifyCustomerIntentDeterministic({
      message: "أريد مطور تطبيقات Flutter.",
      previousContext: emptyCtx,
      locale: "ar",
    });
    const mobRec = reconcileConversationContext({
      previousContext: emptyCtx,
      analysis: mobIntent,
      message: "أريد مطور تطبيقات Flutter.",
      categories: REAL_CATEGORIES,
      locale: "ar",
      action: "message",
    });
    const mobRanked = rankRecommendationCandidates({
      candidates: catalog,
      criteria: buildServiceSearchCriteria(mobRec.nextContext.activeSlots),
      locale: "ar",
    });
    assert.equal(
      mobRanked.items.some((i) => i.serviceId === "svc-miscategorized-webdev-in-edu"),
      false,
    );
  });
});
