import "server-only";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { formatServicePrice } from "@/features/services/utils";
import {
  AI_CORE_SECURITY_SYSTEM_PREAMBLE,
  AI_INPUT_LIMITS,
  AI_JSON_OUTPUT_SECURITY_RULE,
  AiServiceError,
  callStructuredAi,
  detectPromptInjection,
  isAiProviderConfigured,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
} from "@/lib/ai";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ProviderDeliveryPreference,
  ServicePricingModel,
  ServiceRequestRow,
  ServiceRow,
} from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import {
  buildDeterministicGroundedReply,
  buildDeterministicProfileImprovement,
  type RealServiceFactContext,
} from "./fallback-helpers";
import {
  categoryCheckAiOutputSchema,
  clampWritingTextToLimit,
  descriptionRefineAiOutputSchema,
  hasSufficientWritingContext,
  profileImproveAiOutputSchema,
  replySuggestAiOutputSchema,
  serviceDraftAiOutputSchema,
  WRITING_FIELD_MAX_CHARS,
  type CategoryCheckRequestInput,
  type CategoryCheckResult,
  type DescriptionRefineRequestInput,
  type DescriptionRefineResult,
  type ProfileImproveRequestInput,
  type ProfileImproveResult,
  type ReplySuggestRequestInput,
  type ReplySuggestResult,
  type ServiceDraftRequestInput,
  type ServiceDraftSuggestion,
  type WritingAssistantFieldType,
} from "./schemas";
import {
  buildDeterministicServiceDraft,
  CATEGORY_MISMATCH_CONFIDENCE_THRESHOLD,
  evaluateCategoryMismatchDeterministic,
  extractExplicitPricingFromText,
  verifyTaxonomyAgainstCatalog,
} from "./taxonomy-matcher";

function serializeCategoriesForPrompt(
  categories: Awaited<ReturnType<typeof getActiveCategoriesWithSubcategories>>,
): string {
  return JSON.stringify(
    categories
      .filter((c) => c.isActive)
      .map((c) => ({
        slug: c.slug,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        subcategories: c.subcategories
          .filter((s) => s.isActive)
          .map((s) => ({
            slug: s.slug,
            nameAr: s.nameAr,
            nameEn: s.nameEn,
          })),
      })),
  );
}

function assertSafeUserText(text: string): void {
  const injection = detectPromptInjection(text);
  if (injection.flagged) {
    throw new AiServiceError({
      code: "AI_PROMPT_INJECTION_BLOCKED",
      message: "Prompt injection pattern detected in provider input.",
    });
  }
}

/**
 * 1. Provider Assistant — Service Creation Draft (`POST /api/ai/provider/service-draft`)
 */
export async function generateProviderServiceDraft(
  input: ServiceDraftRequestInput,
  actor: AuthenticatedAiActor,
): Promise<ServiceDraftSuggestion> {
  const cleanPrompt = sanitizeAiUserInput(
    input.prompt,
    AI_INPUT_LIMITS.maxServicePromptChars,
  );
  assertSafeUserText(cleanPrompt);

  const categories = await getActiveCategoriesWithSubcategories();

  if (!isAiProviderConfigured()) {
    const fallback = buildDeterministicServiceDraft({
      prompt: cleanPrompt,
      categories,
      locale: input.locale,
      providerCity: input.providerCity,
      providerArea: input.providerArea,
      providerDeliveryPreference: input.providerDeliveryPreference,
    });
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "service_draft",
      status: "fallback",
      locale: input.locale,
      metadata: { reason: "ai_not_configured" },
    });
    return fallback;
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget exceeded.",
    });
  }

  const taxonomyJson = serializeCategoriesForPrompt(categories);
  const explicitPricing = extractExplicitPricingFromText(cleanPrompt);

  const systemPrompt = [
    "You are the Dalilak AI Provider Assistant helping a Yemeni marketplace service provider draft a professional service listing.",
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    AI_JSON_OUTPUT_SECURITY_RULE,
    "AVAILABLE PLATFORM CATEGORIES & SUBCATEGORIES (ONLY use slugs from this exact JSON list; NEVER invent a new category or subcategory):",
    taxonomyJson,
    "STRICT FIELD RULES:",
    "- Write clear, truthful, professional Arabic titleAr & descriptionAr (and optional titleEn / descriptionEn).",
    "- NEVER invent certificates, academic degrees, years of experience, guarantees, or discounts not stated by the provider.",
    "- Set `priceAmount` ONLY if the provider explicitly wrote a price number in their prompt; otherwise set `priceAmount` to null.",
    "- Include `missingInfoHints` in the user's requested locale listing important missing details (e.g. price, delivery mode, governorate, cover image).",
    "- If the input is too vague to identify the service clearly, set `needsClarification: true` and provide a short `clarificationQuestion`.",
    "Return JSON matching: { titleAr, titleEn, descriptionAr, descriptionEn, categorySlug, subcategorySlug, pricingModel, priceAmount, currencyCode, pricingUnit, deliveryType, city, area, specialization, keywords, missingInfoHints, confidence, needsClarification, clarificationQuestion }.",
  ].join("\n\n");

  const userPrompt = [
    `Locale: ${input.locale}`,
    input.providerCity ? `Provider default city: ${input.providerCity}` : "",
    input.providerArea ? `Provider default area: ${input.providerArea}` : "",
    input.providerDeliveryPreference
      ? `Provider default delivery preference: ${input.providerDeliveryPreference}`
      : "",
    wrapUntrustedUserContent("provider_service_brief", cleanPrompt),
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const completion = await callStructuredAi(
      {
        feature: "service_draft",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.25,
        maxTokens: 1100,
        locale: input.locale,
      },
      serviceDraftAiOutputSchema,
    );

    // Strictly verify proposed category/subcategory against real DB catalog
    const verifiedTax = verifyTaxonomyAgainstCatalog(categories, {
      categorySlug: completion.data.categorySlug,
      subcategorySlug: completion.data.subcategorySlug,
    });

    // Guardrail: never allow LLM to invent a price if user did not mention any number
    const safePriceAmount =
      explicitPricing.priceAmount !== null
        ? completion.data.priceAmount ?? explicitPricing.priceAmount
        : null;

    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "service_draft",
      status: "success",
      locale: input.locale,
      usage: completion.usage,
      metadata: {
        matchedCategory: verifiedTax.category?.slug ?? null,
        needsClarification: completion.data.needsClarification,
      },
    });

    return {
      titleAr: completion.data.titleAr,
      titleEn: completion.data.titleEn,
      descriptionAr: completion.data.descriptionAr,
      descriptionEn: completion.data.descriptionEn,
      categoryId: verifiedTax.category?.id ?? null,
      categoryNameAr: verifiedTax.category?.nameAr ?? null,
      categoryNameEn: verifiedTax.category?.nameEn ?? null,
      subcategoryId: verifiedTax.subcategory?.id ?? null,
      subcategoryNameAr: verifiedTax.subcategory?.nameAr ?? null,
      subcategoryNameEn: verifiedTax.subcategory?.nameEn ?? null,
      pricingModel: completion.data.pricingModel,
      priceAmount: safePriceAmount,
      currencyCode: safePriceAmount !== null ? (completion.data.currencyCode ?? "YER") : null,
      pricingUnit: completion.data.pricingUnit,
      deliveryType: completion.data.deliveryType,
      city: completion.data.city ?? (input.providerCity?.trim() || null),
      area: completion.data.area ?? (input.providerArea?.trim() || null),
      specialization: completion.data.specialization,
      keywords: completion.data.keywords,
      missingInfoHints: completion.data.missingInfoHints,
      confidence: completion.data.confidence,
      needsClarification: completion.data.needsClarification,
      clarificationQuestion: completion.data.clarificationQuestion,
      source: "ai",
    };
  } catch (error) {
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "service_draft",
      status:
        error instanceof AiServiceError && error.code === "AI_TIMEOUT"
          ? "timeout"
          : error instanceof AiServiceError &&
              (error.code === "AI_INVALID_JSON" ||
                error.code === "AI_SCHEMA_VALIDATION_FAILED")
            ? "invalid_output"
            : "error",
      locale: input.locale,
      usage: error instanceof AiServiceError ? error.usage : undefined,
      metadata: {
        errorCode: error instanceof AiServiceError ? error.code : "UNKNOWN",
      },
    });
    throw error;
  }
}

/**
 * 2. Provider Assistant — Automatic Category Mismatch Detection (`POST /api/ai/provider/category-check`)
 */
export async function checkProviderServiceCategoryMismatch(
  input: CategoryCheckRequestInput,
  actor: AuthenticatedAiActor,
): Promise<CategoryCheckResult> {
  const titleAr = sanitizeAiUserInput(input.titleAr, AI_INPUT_LIMITS.maxServiceTitleChars);
  const titleEn = sanitizeAiUserInput(input.titleEn, AI_INPUT_LIMITS.maxServiceTitleChars);
  const descriptionAr = sanitizeAiUserInput(
    input.descriptionAr,
    AI_INPUT_LIMITS.maxServiceDescriptionChars,
  );
  const descriptionEn = sanitizeAiUserInput(
    input.descriptionEn,
    AI_INPUT_LIMITS.maxServiceDescriptionChars,
  );

  const combined = [titleAr, titleEn, descriptionAr, descriptionEn]
    .filter(Boolean)
    .join("\n");
  if (combined.length < 8) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message: "Service title or description is too short to evaluate category alignment.",
    });
  }
  assertSafeUserText(combined);

  const categories = await getActiveCategoriesWithSubcategories();
  const selectedCategory =
    categories.find(
      (c) =>
        c.id === input.selectedCategoryId || c.slug === input.selectedCategoryId,
    ) ?? null;

  if (!selectedCategory) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message: "Selected category does not exist in active platform categories.",
    });
  }

  if (!isAiProviderConfigured()) {
    const fallback = evaluateCategoryMismatchDeterministic({
      titleAr,
      titleEn,
      descriptionAr,
      descriptionEn,
      selectedCategoryId: selectedCategory.id,
      categories,
      locale: input.locale,
    });
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "category_check",
      status: "fallback",
      locale: input.locale,
      metadata: {
        isMismatch: fallback.isMismatch,
        confidence: fallback.confidence,
      },
    });
    return fallback;
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    const fallback = evaluateCategoryMismatchDeterministic({
      titleAr,
      titleEn,
      descriptionAr,
      descriptionEn,
      selectedCategoryId: selectedCategory.id,
      categories,
      locale: input.locale,
    });
    return fallback;
  }

  const taxonomyJson = serializeCategoriesForPrompt(categories);
  const systemPrompt = [
    "You are the Dalilak Category Verification Auditor.",
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    AI_JSON_OUTPUT_SECURITY_RULE,
    "AVAILABLE REAL PLATFORM CATEGORIES & SUBCATEGORIES (NEVER invent any category or slug outside this list):",
    taxonomyJson,
    "TASK:",
    "- Compare the provider's service title and description against their currently selected category.",
    "- If the service clearly belongs to a DIFFERENT category from the list above (for example, tutoring/math lessons placed under Graphic Design), set `isMismatch: true`, pick the exact `suggestedCategorySlug` and matching `suggestedSubcategorySlug` from the list, set `confidence` accurately (0.0 to 1.0), and explain clearly in Arabic (`reasonAr`) and English (`reasonEn`).",
    "- If the selected category already fits, set `isMismatch: false`.",
    "- If the content is ambiguous or confidence < 0.65, set `isMismatch: false`, `needsClarification: true`, and ask a brief clarifying question (`clarificationQuestionAr`, `clarificationQuestionEn`) instead of guessing.",
    "Return JSON: { isMismatch, suggestedCategorySlug, suggestedSubcategorySlug, confidence, reasonAr, reasonEn, needsClarification, clarificationQuestionAr, clarificationQuestionEn }.",
  ].join("\n\n");

  const userPrompt = [
    `Selected category slug: ${selectedCategory.slug} (${selectedCategory.nameAr} / ${selectedCategory.nameEn})`,
    wrapUntrustedUserContent("service_content", combined),
  ].join("\n");

  try {
    const completion = await callStructuredAi(
      {
        feature: "category_check",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature: 0.1,
        maxTokens: 600,
        locale: input.locale,
      },
      categoryCheckAiOutputSchema,
    );

    const verified = verifyTaxonomyAgainstCatalog(categories, {
      categorySlug: completion.data.suggestedCategorySlug,
      subcategorySlug: completion.data.suggestedSubcategorySlug,
    });

    const isDifferentFromSelected =
      verified.category !== null && verified.category.id !== selectedCategory.id;
    const meetsConfidence =
      completion.data.confidence >= CATEGORY_MISMATCH_CONFIDENCE_THRESHOLD;

    // Enforce strict grounding: reject invented categories and low-confidence guesses!
    const finalIsMismatch =
      completion.data.isMismatch && isDifferentFromSelected && meetsConfidence;
    const finalNeedsClarification =
      completion.data.needsClarification ||
      (completion.data.isMismatch && (!isDifferentFromSelected || !meetsConfidence));

    const reason =
      input.locale === "ar"
        ? completion.data.reasonAr || completion.data.reasonEn
        : completion.data.reasonEn || completion.data.reasonAr;

    const clarificationQuestion = finalNeedsClarification
      ? (input.locale === "ar"
          ? completion.data.clarificationQuestionAr ||
            "يرجى إضافة تفاصيل أكثر عن طبيعة الخدمة لنتمكن من التحقق من التصنيف الأنسب."
          : completion.data.clarificationQuestionEn ||
            "Please add a bit more detail about your service so we can confirm the best category.")
      : null;

    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "category_check",
      status: "success",
      locale: input.locale,
      usage: completion.usage,
      metadata: {
        isMismatch: finalIsMismatch,
        confidence: completion.data.confidence,
        suggestedCategory: verified.category?.slug ?? null,
      },
    });

    return {
      isMismatch: finalIsMismatch,
      confidence: completion.data.confidence,
      selectedCategoryId: selectedCategory.id,
      selectedCategoryNameAr: selectedCategory.nameAr,
      selectedCategoryNameEn: selectedCategory.nameEn,
      suggestedCategoryId: finalIsMismatch ? (verified.category?.id ?? null) : null,
      suggestedCategoryNameAr: finalIsMismatch
        ? (verified.category?.nameAr ?? null)
        : null,
      suggestedCategoryNameEn: finalIsMismatch
        ? (verified.category?.nameEn ?? null)
        : null,
      suggestedSubcategoryId: finalIsMismatch
        ? (verified.subcategory?.id ?? null)
        : null,
      suggestedSubcategoryNameAr: finalIsMismatch
        ? (verified.subcategory?.nameAr ?? null)
        : null,
      suggestedSubcategoryNameEn: finalIsMismatch
        ? (verified.subcategory?.nameEn ?? null)
        : null,
      reason,
      needsClarification: finalNeedsClarification,
      clarificationQuestion,
      source: "ai",
    };
  } catch (error) {
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "category_check",
      status:
        error instanceof AiServiceError && error.code === "AI_TIMEOUT"
          ? "timeout"
          : "error",
      locale: input.locale,
      usage: error instanceof AiServiceError ? error.usage : undefined,
      metadata: {
        errorCode: error instanceof AiServiceError ? error.code : "UNKNOWN",
      },
    });
    throw error;
  }
}

/**
 * 3. Provider Assistant — Contextual Writing & Description Refinement (`POST /api/ai/provider/refine-description`)
 *
 * Strictly calls the configured server-side OpenRouter AI model (`callStructuredAi`).
 * Never returns hardcoded, keyword-based, or fabricated responses.
 */
export async function refineProviderServiceDescription(
  input: DescriptionRefineRequestInput,
  actor: AuthenticatedAiActor,
): Promise<DescriptionRefineResult> {
  const fieldType: WritingAssistantFieldType =
    input.fieldType ?? "service_description";
  const fieldMaxLimit = WRITING_FIELD_MAX_CHARS[fieldType];
  const effectiveMaxChars = Math.min(
    input.maxChars ?? fieldMaxLimit,
    fieldMaxLimit,
  );

  const cleanDescription = sanitizeAiUserInput(
    input.currentDescription ?? "",
    AI_INPUT_LIMITS.maxServiceDescriptionChars,
  );
  const cleanCounterpart = sanitizeAiUserInput(
    input.counterpartText ?? "",
    AI_INPUT_LIMITS.maxServiceDescriptionChars,
  );
  const cleanUserPrompt = sanitizeAiUserInput(input.userPrompt ?? "", 600);
  const cleanTitle = sanitizeAiUserInput(
    input.currentTitle ?? "",
    AI_INPUT_LIMITS.maxServiceTitleChars,
  );
  const cleanCategory = input.categoryName
    ? sanitizeAiUserInput(input.categoryName, 120)
    : "";
  const cleanSubcategory = input.subcategoryName
    ? sanitizeAiUserInput(input.subcategoryName, 120)
    : "";
  const cleanSpecialization = sanitizeAiUserInput(
    input.specialization ||
      actor.providerProfile?.primary_specialization ||
      "",
    120,
  );
  const rawSkills =
    input.skills && input.skills.length > 0
      ? input.skills
      : (actor.providerProfile?.skills ?? []);
  const cleanSkills = rawSkills
    .map((s) => sanitizeAiUserInput(s, 60))
    .filter(Boolean)
    .slice(0, 25);
  const cleanCity = input.city ? sanitizeAiUserInput(input.city, 80) : "";
  const cleanPricing = input.pricingSummary
    ? sanitizeAiUserInput(input.pricingSummary, 120)
    : "";
  const safeYears =
    typeof input.yearsOfExperience === "number" && input.yearsOfExperience > 0
      ? input.yearsOfExperience
      : undefined;

  if (
    !hasSufficientWritingContext({
      action: input.action,
      currentDescription: cleanDescription,
      counterpartText: cleanCounterpart,
      userPrompt: cleanUserPrompt,
      currentTitle: cleanTitle,
      categoryName: cleanCategory,
      subcategoryName: cleanSubcategory,
      specialization: cleanSpecialization,
      skills: cleanSkills,
    })
  ) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message:
        input.locale === "ar"
          ? "يرجى كتابة نص أو نبذة قصيرة (أو تعبئة العنوان/التخصص) ليتمكن المساعد من الصياغة بدقة."
          : "Please enter text or a short description (or fill in the title/specialization) so AI can assist accurately.",
    });
  }

  assertSafeUserText(
    [
      cleanTitle,
      cleanDescription,
      cleanCounterpart,
      cleanUserPrompt,
      cleanCategory,
      cleanSubcategory,
      cleanSpecialization,
      cleanSkills.join(", "),
      cleanCity,
      cleanPricing,
    ]
      .filter(Boolean)
      .join("\n"),
  );

  if (!isAiProviderConfigured()) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider credentials are not configured on the server.",
    });
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget exceeded.",
    });
  }

  const fieldRoleDescriptions: Record<WritingAssistantFieldType, string> = {
    service_description:
      "a marketplace service listing description explaining clearly what the client receives, scope, and workflow",
    profile_bio:
      "a provider's professional profile biography introducing their real expertise and services to prospective clients",
    experience_summary:
      "a provider's practical experience summary highlighting their real background, domains practiced, and work approach",
    portfolio_description:
      "a portfolio project description summarizing the project goal, work executed, and tools/skills applied",
  };

  const targetLangName =
    input.targetLanguage === "ar"
      ? "Arabic (clear, natural Modern Standard Arabic)"
      : "English (clear, natural professional English)";

  const actionDirectives: Record<DescriptionRefineRequestInput["action"], string> = {
    generate: `Draft a clear, engaging, professional text for ${fieldRoleDescriptions[fieldType]} grounded strictly in the provided context, brief, and any existing draft.`,
    improve:
      "Improve overall clarity, structure, readability, and professional tone while keeping every fact strictly faithful to the original text.",
    rewrite_professional:
      "Rewrite in a polished, professional marketplace tone suitable for clients, without adding unstated claims.",
    fix_grammar:
      "Correct only grammar, spelling, and punctuation errors while preserving the original meaning, tone, and structure.",
    fix_spelling:
      "Fix only spelling, grammar, and punctuation errors while keeping the original wording and meaning intact.",
    shorten:
      "Condense the existing text into a crisp, concise, high-impact version preserving all essential facts.",
    expand:
      "Organize and expand the existing text clearly (e.g. structured paragraphs or concise bullet points) elaborating ONLY on what the provider already stated — never invent new facts.",
    translate: `Translate the provided source text accurately and naturally into ${targetLangName}, preserving every stated detail without adding or omitting claims.`,
    clarify:
      "Make the scope and expectations easier for clients to understand using simple, direct phrasing.",
    extract_highlights:
      "Extract 3-6 concise factual highlights strictly from the provider's text into `highlights`.",
    suggest_title:
      "Suggest 3-5 clear, accurate titles strictly matching the description into `suggestedTitles`.",
  };

  const systemPrompt = [
    `You are the Dalilak Contextual AI Writing Assistant helping a service provider write ${fieldRoleDescriptions[fieldType]}.`,
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    AI_JSON_OUTPUT_SECURITY_RULE,
    `FIELD TYPE: ${fieldType} (strict maximum length: ${effectiveMaxChars} characters — keep \`refinedText\` well below ${effectiveMaxChars} characters).`,
    `ACTION: ${input.action} — ${actionDirectives[input.action]}`,
    `REQUIRED OUTPUT LANGUAGE: Write \`refinedText\` (and any \`highlights\` / \`suggestedTitles\`) STRICTLY in ${targetLangName}, regardless of the interface locale or input language.`,
    `SUMMARY LANGUAGE: Write \`summaryOfChanges\` briefly in ${input.locale === "ar" ? "Arabic" : "English"}.`,
    "STRICT TRUTHFULNESS & ANTI-HALLUCINATION RULES:",
    "- NEVER invent qualifications, academic degrees, certifications, licenses, awards, employers, client names, or statistics.",
    "- NEVER invent years of experience unless an explicit positive `Years of experience` value is provided in the context.",
    "- NEVER invent prices, discounts, turnaround promises, or guaranteed outcomes.",
    "- Use ONLY the non-sensitive context and text provided by the user.",
    "Return JSON: { refinedText, highlights, suggestedTitles, summaryOfChanges }.",
  ].join("\n\n");

  const translationSource =
    input.action === "translate" && !cleanDescription && cleanCounterpart
      ? cleanCounterpart
      : cleanDescription;

  const userPrompt = [
    cleanTitle ? `Title / Headline: ${cleanTitle}` : "",
    cleanCategory ? `Category: ${cleanCategory}` : "",
    cleanSubcategory ? `Subcategory: ${cleanSubcategory}` : "",
    cleanSpecialization ? `Specialization: ${cleanSpecialization}` : "",
    cleanSkills.length > 0 ? `Skills: ${cleanSkills.join(", ")}` : "",
    safeYears !== undefined ? `Years of experience: ${safeYears}` : "",
    input.deliveryType ? `Delivery mode: ${input.deliveryType}` : "",
    cleanCity ? `City: ${cleanCity}` : "",
    cleanPricing ? `Pricing context: ${cleanPricing}` : "",
    cleanUserPrompt
      ? wrapUntrustedUserContent("provider_brief", cleanUserPrompt)
      : "",
    translationSource
      ? wrapUntrustedUserContent("current_field_text", translationSource)
      : "",
    cleanCounterpart && translationSource !== cleanCounterpart
      ? wrapUntrustedUserContent("counterpart_language_text", cleanCounterpart)
      : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const completion = await callStructuredAi(
      {
        feature: "description_refine",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
        temperature:
          input.action === "fix_grammar" ||
          input.action === "fix_spelling" ||
          input.action === "translate"
            ? 0.15
            : 0.3,
        maxTokens: 1000,
        locale: input.locale,
      },
      descriptionRefineAiOutputSchema,
    );

    const clampedRefinedText = clampWritingTextToLimit(
      completion.data.refinedText,
      effectiveMaxChars,
    );

    if (
      input.action !== "extract_highlights" &&
      input.action !== "suggest_title" &&
      !clampedRefinedText
    ) {
      throw new AiServiceError({
        code: "AI_SCHEMA_VALIDATION_FAILED",
        message: "AI returned an empty text suggestion.",
      });
    }

    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "description_refine",
      status: "success",
      locale: input.locale,
      usage: completion.usage,
      metadata: {
        action: input.action,
        fieldType,
        targetLanguage: input.targetLanguage,
      },
    });

    return {
      action: input.action,
      fieldType,
      targetLanguage: input.targetLanguage,
      originalText: cleanDescription,
      refinedText: clampedRefinedText,
      highlights: completion.data.highlights,
      suggestedTitles: completion.data.suggestedTitles,
      summaryOfChanges: completion.data.summaryOfChanges,
      source: "ai",
    };
  } catch (error) {
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "description_refine",
      status:
        error instanceof AiServiceError && error.code === "AI_TIMEOUT"
          ? "timeout"
          : error instanceof AiServiceError &&
              (error.code === "AI_INVALID_JSON" ||
                error.code === "AI_SCHEMA_VALIDATION_FAILED")
            ? "invalid_output"
            : "error",
      locale: input.locale,
      usage: error instanceof AiServiceError ? error.usage : undefined,
      metadata: {
        action: input.action,
        fieldType,
        errorCode: error instanceof AiServiceError ? error.code : "UNKNOWN",
      },
    });
    throw error;
  }
}

/**
 * 4. Provider Assistant — Profile Improvement (`POST /api/ai/provider/profile-improve`)
 */
export async function improveProviderProfileContent(
  input: ProfileImproveRequestInput,
  actor: AuthenticatedAiActor,
): Promise<ProfileImproveResult> {
  const combinedText = [
    input.displayName,
    input.primarySpecialization,
    input.headlineAr,
    input.headlineEn,
    input.bioAr,
    input.bioEn,
    input.experienceSummary,
    input.skills.join(", "),
  ]
    .filter(Boolean)
    .join("\n");

  if (combinedText.trim().length < 4) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message: "Please provide at least your specialization or a short bio first.",
    });
  }
  assertSafeUserText(combinedText);

  if (!isAiProviderConfigured()) {
    const fallback = buildDeterministicProfileImprovement(input);
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "profile_improve",
      status: "fallback",
      locale: input.locale,
    });
    return fallback;
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget exceeded.",
    });
  }

  const systemPrompt = [
    "You are the Dalilak AI Provider Profile Advisor.",
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    AI_JSON_OUTPUT_SECURITY_RULE,
    "TASK:",
    "- Improve the provider's Arabic/English headline, bio, experience summary, and organize their skills clearly based ONLY on the facts they provided.",
    "- Identify real missing fields (`missingFields`) and practical clarity tips (`clarityTips`) in the user's locale.",
    "- STRICTLY FORBIDDEN: Never invent academic degrees, certificates, employers, clients, awards, or extra years of experience.",
    "Return JSON: { headlineAr, headlineEn, bioAr, bioEn, experienceSummary, organizedSkills, missingFields, clarityTips }.",
  ].join("\n\n");

  const profileSnapshot = JSON.stringify({
    displayName: input.displayName,
    primaryCategoryName: input.primaryCategoryName,
    primarySpecialization: input.primarySpecialization,
    headlineAr: input.headlineAr,
    headlineEn: input.headlineEn,
    bioAr: input.bioAr,
    bioEn: input.bioEn,
    experienceSummary: input.experienceSummary,
    yearsOfExperience: input.yearsOfExperience,
    skills: input.skills,
    city: input.city,
    area: input.area,
    qualificationsCount: input.qualificationsCount,
  });

  try {
    const completion = await callStructuredAi(
      {
        feature: "profile_improve",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `Locale: ${input.locale}\n${wrapUntrustedUserContent("provider_profile", profileSnapshot)}`,
          },
        ],
        temperature: 0.25,
        maxTokens: 1100,
        locale: input.locale,
      },
      profileImproveAiOutputSchema,
    );

    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "profile_improve",
      status: "success",
      locale: input.locale,
      usage: completion.usage,
    });

    return {
      ...completion.data,
      source: "ai",
    };
  } catch (error) {
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "profile_improve",
      status:
        error instanceof AiServiceError && error.code === "AI_TIMEOUT"
          ? "timeout"
          : "error",
      locale: input.locale,
      usage: error instanceof AiServiceError ? error.usage : undefined,
      metadata: {
        errorCode: error instanceof AiServiceError ? error.code : "UNKNOWN",
      },
    });
    throw error;
  }
}

/**
 * 5. Provider Assistant — Customer Reply Suggestions (`POST /api/ai/provider/suggest-reply`)
 *
 * SECURITY:
 * - Strictly requires an activated provider profile.
 * - Verifies ownership of `serviceId` and/or `requestId` against `actor.providerProfile.id`
 *   in Supabase before reading any data (prevents IDOR / cross-provider access).
 */
export async function suggestProviderCustomerReply(
  input: ReplySuggestRequestInput,
  actor: AuthenticatedAiActor,
): Promise<ReplySuggestResult> {
  if (!actor.providerProfile) {
    throw new AiServiceError({
      code: "AI_FORBIDDEN",
      message: "Provider profile is required to generate customer replies.",
      statusCode: 403,
    });
  }

  const cleanInquiry = sanitizeAiUserInput(
    input.customerMessage,
    AI_INPUT_LIMITS.maxCustomerInquiryChars,
  );
  assertSafeUserText(cleanInquiry);

  const supabase = await createSupabaseServerClient();
  const providerId = actor.providerProfile.id;

  let resolvedServiceRow: ServiceRow | null = null;
  let resolvedRequestRow: ServiceRequestRow | null = null;

  if (input.requestId) {
    const { data: reqData, error: reqError } = await supabase
      .from("service_requests")
      .select("*")
      .eq("id", input.requestId)
      .maybeSingle<ServiceRequestRow>();

    if (reqError || !reqData || reqData.provider_id !== providerId) {
      throw new AiServiceError({
        code: "AI_FORBIDDEN",
        message: "You do not have access to this service request.",
        statusCode: 403,
      });
    }
    resolvedRequestRow = reqData;
  }

  const targetServiceId = input.serviceId ?? resolvedRequestRow?.service_id;
  if (targetServiceId) {
    const { data: svcData, error: svcError } = await supabase
      .from("services")
      .select("*")
      .eq("id", targetServiceId)
      .maybeSingle<ServiceRow>();

    if (svcError || !svcData || svcData.provider_id !== providerId) {
      throw new AiServiceError({
        code: "AI_FORBIDDEN",
        message: "You do not own the requested service.",
        statusCode: 403,
      });
    }
    resolvedServiceRow = svcData;
  } else {
    // Default to the provider's most recent active/published service if none specified
    const { data: firstSvc } = await supabase
      .from("services")
      .select("*")
      .eq("provider_id", providerId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .returns<ServiceRow[]>();
    resolvedServiceRow = firstSvc?.[0] ?? null;
  }

  const serviceFacts: RealServiceFactContext = resolvedServiceRow
    ? {
        id: resolvedServiceRow.id,
        titleAr: resolvedServiceRow.title_ar,
        titleEn: resolvedServiceRow.title_en,
        descriptionAr: resolvedServiceRow.description_ar,
        descriptionEn: resolvedServiceRow.description_en,
        pricingModel: resolvedServiceRow.pricing_model as ServicePricingModel,
        priceAmount:
          resolvedServiceRow.price_amount !== null &&
          resolvedServiceRow.price_amount !== undefined
            ? Number(resolvedServiceRow.price_amount)
            : null,
        currencyCode: resolvedServiceRow.currency_code || "YER",
        pricingUnit: resolvedServiceRow.pricing_unit,
        deliveryType:
          (resolvedServiceRow.delivery_type as ProviderDeliveryPreference | null) ??
          actor.providerProfile.delivery_preference ??
          "both",
        city: resolvedServiceRow.city ?? actor.providerProfile.city,
        area: resolvedServiceRow.area ?? actor.providerProfile.area,
        providerDisplayName: actor.providerProfile.display_name,
        requestDescription: resolvedRequestRow?.description ?? null,
        requestDeliveryType: resolvedRequestRow?.delivery_type ?? null,
        requestLocation: resolvedRequestRow?.location ?? null,
      }
    : {
        id: actor.providerProfile.id,
        titleAr:
          actor.providerProfile.primary_specialization ||
          actor.providerProfile.display_name,
        titleEn: actor.providerProfile.headline_en,
        descriptionAr: actor.providerProfile.bio_ar || "",
        descriptionEn: actor.providerProfile.bio_en,
        pricingModel: "custom_quote",
        priceAmount: null,
        currencyCode: "YER",
        pricingUnit: null,
        deliveryType: actor.providerProfile.delivery_preference ?? "both",
        city: actor.providerProfile.city,
        area: actor.providerProfile.area,
        providerDisplayName: actor.providerProfile.display_name,
      };

  if (!isAiProviderConfigured()) {
    const fallback = buildDeterministicGroundedReply({
      customerMessage: cleanInquiry,
      service: serviceFacts,
      locale: input.locale,
      tone: input.tone,
    });
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "reply_suggest",
      status: "fallback",
      locale: input.locale,
      metadata: { tone: input.tone, hasService: Boolean(resolvedServiceRow) },
    });
    return fallback;
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget exceeded.",
    });
  }

  const formattedPrice = formatServicePrice(
    serviceFacts.priceAmount,
    serviceFacts.currencyCode,
    serviceFacts.pricingUnit,
    input.locale,
    serviceFacts.pricingModel,
  );

  const systemPrompt = [
    "You are the Dalilak Provider Reply Assistant drafting a suggested reply for a service provider to review before sending to a customer.",
    AI_CORE_SECURITY_SYSTEM_PREAMBLE,
    AI_JSON_OUTPUT_SECURITY_RULE,
    "REAL VERIFIED SERVICE DATA FROM DALILAK DATABASE (ONLY cite facts from this object):",
    JSON.stringify({
      providerName: serviceFacts.providerDisplayName,
      serviceTitleAr: serviceFacts.titleAr,
      serviceTitleEn: serviceFacts.titleEn,
      descriptionAr: serviceFacts.descriptionAr.slice(0, 600),
      pricingModel: serviceFacts.pricingModel,
      listedPriceFormatted: formattedPrice,
      priceAmount: serviceFacts.priceAmount,
      currencyCode: serviceFacts.currencyCode,
      pricingUnit: serviceFacts.pricingUnit,
      deliveryType: serviceFacts.deliveryType,
      city: serviceFacts.city,
      area: serviceFacts.area,
      requestContext: serviceFacts.requestDescription
        ? {
            deliveryType: serviceFacts.requestDeliveryType,
          }
        : null,
    }),
    `TONE: ${input.tone}. RESPONSE LANGUAGE: ${input.locale === "ar" ? "Arabic" : "English"}.`,
    "STRICT ANTI-HALLUCINATION RULES:",
    "- NEVER invent prices, discounts, exact dates/times, schedules, warranties, or policies not present in the JSON above.",
    "- If the customer asks about something not in the service data (like exact available hours or a custom quote price), politely state that you will confirm it directly and note that in `missingDetailsNote`.",
    "Return JSON: { suggestedReply, usedFacts, missingDetailsNote }.",
  ].join("\n\n");

  try {
    const completion = await callStructuredAi(
      {
        feature: "reply_suggest",
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: wrapUntrustedUserContent("customer_inquiry", cleanInquiry),
          },
        ],
        temperature: 0.25,
        maxTokens: 700,
        locale: input.locale,
      },
      replySuggestAiOutputSchema,
    );

    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "reply_suggest",
      status: "success",
      locale: input.locale,
      usage: completion.usage,
      metadata: { tone: input.tone, hasService: Boolean(resolvedServiceRow) },
    });

    return {
      ...completion.data,
      serviceTitle:
        input.locale === "ar"
          ? serviceFacts.titleAr
          : serviceFacts.titleEn || serviceFacts.titleAr,
      source: "ai",
    };
  } catch (error) {
    await recordAiUsageLog({
      userId: actor.userId,
      actorScope: "provider",
      feature: "reply_suggest",
      status:
        error instanceof AiServiceError && error.code === "AI_TIMEOUT"
          ? "timeout"
          : "error",
      locale: input.locale,
      usage: error instanceof AiServiceError ? error.usage : undefined,
      metadata: {
        errorCode: error instanceof AiServiceError ? error.code : "UNKNOWN",
      },
    });
    throw error;
  }
}
