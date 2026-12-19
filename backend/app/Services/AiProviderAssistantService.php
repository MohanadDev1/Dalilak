<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\Ai\AiConfig;
use App\Support\Ai\AiSecurity;
use App\Support\Ai\AiServiceException;
use App\Support\Ai\AiTransportInterface;
use App\Support\Ai\AiUsageService;
use Illuminate\Database\ConnectionInterface;

/**
 * Authoritative R09 Provider AI Writing & Operations Assistant (`F-068`).
 *
 * Implements ALL 5 Provider AI operations:
 * 1. `serviceDraft` (`POST /api/v1/ai/provider/service-draft`) — enforces `ProviderReadinessService::canCreateService`
 * 2. `categoryCheck` (`POST /api/v1/ai/provider/category-check`) — validates taxonomy strictly against real DB categories
 * 3. `refineDescription` (`POST /api/v1/ai/provider/refine-description`) — all 11 actions & 4 UX10 field types, independent `targetLanguage`, clean boundary clamping
 * 4. `profileImprove` (`POST /api/v1/ai/provider/profile-improve`) — anti-hallucination profile guidance
 * 5. `suggestReply` (`POST /api/v1/ai/provider/suggest-reply`) — strict RLS ownership check on `serviceId`/`requestId` (403 IDOR block)
 *
 * Security & Honesty Invariants:
 * - Never returns hardcoded keyword-generated language responses when AI is disabled:
 *   strictly fails with `503 AI_NOT_CONFIGURED` so disabled integration clearly reports unavailable.
 * - Enforces daily budget caps (`503 AI_BUDGET_EXCEEDED`), prompt-injection blocking (`400`),
 *   input length limits (`400`), and redacted compact telemetry logging.
 */
final class AiProviderAssistantService
{
    public const WRITING_FIELD_MAX_CHARS = [
        'service_description' => 3000,
        'profile_bio' => 2000,
        'experience_summary' => 2000,
        'portfolio_description' => 2000,
    ];

    public const DESCRIPTION_REFINE_ACTIONS = [
        'generate',
        'improve',
        'rewrite_professional',
        'fix_grammar',
        'fix_spelling',
        'shorten',
        'expand',
        'translate',
        'clarify',
        'extract_highlights',
        'suggest_title',
    ];

    public function __construct(
        private readonly PublicCatalogService $catalog,
        private readonly ProviderReadinessService $readiness,
        private readonly AiTransportInterface $transport,
        private readonly AiUsageService $usage,
    ) {}

    /**
     * 1. Provider Service Draft (`POST /api/v1/ai/provider/service-draft`)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function serviceDraft(string $actorId, array $input): array
    {
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';

        // Enforce mandatory provider readiness gate (`canCreateService`) server-side
        $readinessEval = $this->readiness->evaluateForUser($actorId);
        if (! ($readinessEval['canCreateService'] ?? false)) {
            throw new AiServiceException(
                'PROVIDER_NOT_ELIGIBLE',
                'Provider has not completed mandatory readiness requirements to create a service.',
                403,
                null,
                null,
                null,
                ['blockingReasons' => (array) ($readinessEval['blockingReasons'] ?? [])],
            );
        }

        $rawPrompt = is_string($input['prompt'] ?? null) ? trim($input['prompt']) : '';
        if (mb_strlen($rawPrompt, 'UTF-8') > AiConfig::INPUT_LIMITS['maxServicePromptChars']) {
            throw new AiServiceException('AI_INPUT_TOO_LONG', 'Service prompt exceeds maximum length.');
        }
        $cleanPrompt = AiSecurity::sanitizeUserInput($rawPrompt, AiConfig::INPUT_LIMITS['maxServicePromptChars']);
        if (mb_strlen($cleanPrompt, 'UTF-8') < 5) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Service brief must be at least 5 characters.');
        }
        AiSecurity::assertSafeUserText($cleanPrompt, 'Prompt injection pattern detected in service draft input.');

        $this->assertAiEnabledAndWithinBudget();

        $categories = $this->catalog->getActiveCategoriesWithSubcategories();
        $taxonomyJson = $this->serializeTaxonomy($categories);
        $hasExplicitNumber = preg_match('/\d/', $cleanPrompt) === 1;

        $systemPrompt = implode("\n\n", [
            'You are the Dalilak AI Provider Assistant helping a Yemeni marketplace service provider draft a professional service listing.',
            AiSecurity::CORE_SECURITY_PREAMBLE,
            AiSecurity::JSON_OUTPUT_RULE,
            'AVAILABLE PLATFORM CATEGORIES & SUBCATEGORIES (ONLY use slugs from this exact JSON list; NEVER invent a new category or subcategory):',
            $taxonomyJson,
            "STRICT FIELD RULES:\n- Write clear, truthful, professional Arabic titleAr & descriptionAr (and optional titleEn / descriptionEn).\n- NEVER invent certificates, academic degrees, years of experience, guarantees, or discounts.\n- Set `priceAmount` ONLY if the provider explicitly wrote a price number in their prompt; otherwise null.\n- Return JSON: { titleAr, titleEn, descriptionAr, descriptionEn, categorySlug, subcategorySlug, pricingModel, priceAmount, currencyCode, pricingUnit, deliveryType, city, area, specialization, keywords, missingInfoHints, confidence, needsClarification, clarificationQuestion }.",
        ]);

        $userParts = ["Locale: {$locale}"];
        if (! empty($input['providerCity'])) {
            $userParts[] = 'Provider default city: '.AiSecurity::sanitizeUserInput((string) $input['providerCity'], 80);
        }
        if (! empty($input['providerArea'])) {
            $userParts[] = 'Provider default area: '.AiSecurity::sanitizeUserInput((string) $input['providerArea'], 100);
        }
        if (! empty($input['providerDeliveryPreference'])) {
            $userParts[] = 'Provider default delivery preference: '.(string) $input['providerDeliveryPreference'];
        }
        $userParts[] = AiSecurity::wrapUntrustedUserContent('provider_service_brief', $cleanPrompt);

        $completion = $this->callStructuredJson(
            feature: 'service_draft',
            actorId: $actorId,
            locale: $locale,
            systemPrompt: $systemPrompt,
            userPrompt: implode("\n", $userParts),
            maxTokens: 1100,
        );

        $data = $completion['data'];
        $titleAr = trim((string) ($data['titleAr'] ?? ''));
        $descriptionAr = trim((string) ($data['descriptionAr'] ?? ''));
        if (mb_strlen($titleAr, 'UTF-8') < 3 || mb_strlen($descriptionAr, 'UTF-8') < 15) {
            throw new AiServiceException('AI_SCHEMA_VALIDATION_FAILED', 'Service draft output missing valid titleAr or descriptionAr.', null, null, null, $completion['usage']);
        }

        [$matchedCat, $matchedSub] = $this->resolveVerifiedTaxonomy(
            $categories,
            isset($data['categorySlug']) && is_string($data['categorySlug']) ? $data['categorySlug'] : null,
            isset($data['subcategorySlug']) && is_string($data['subcategorySlug']) ? $data['subcategorySlug'] : null,
        );

        // Guardrail: never allow model to fabricate a price when provider gave no number
        $rawPrice = isset($data['priceAmount']) && is_numeric($data['priceAmount']) && (float) $data['priceAmount'] >= 0
            ? (float) $data['priceAmount']
            : null;
        $safePrice = $hasExplicitNumber ? $rawPrice : null;

        $pricingModel = in_array($data['pricingModel'] ?? null, ['fixed', 'starting_at', 'hourly', 'custom_quote'], true)
            ? (string) $data['pricingModel']
            : null;
        $currency = $safePrice !== null
            ? (in_array($data['currencyCode'] ?? null, ['YER', 'USD', 'SAR'], true) ? (string) $data['currencyCode'] : 'YER')
            : null;
        $deliveryType = in_array($data['deliveryType'] ?? null, ['in_person', 'remote', 'both'], true)
            ? (string) $data['deliveryType']
            : null;

        $this->usage->recordUsageLog([
            'userId' => $actorId,
            'actorScope' => 'provider',
            'feature' => 'service_draft',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $completion['usage'],
            'metadata' => ['matchedCategory' => $matchedCat['slug'] ?? null],
        ]);

        return [
            'titleAr' => mb_substr($titleAr, 0, 160, 'UTF-8'),
            'titleEn' => mb_substr(trim((string) ($data['titleEn'] ?? '')), 0, 160, 'UTF-8'),
            'descriptionAr' => mb_substr($descriptionAr, 0, 3000, 'UTF-8'),
            'descriptionEn' => mb_substr(trim((string) ($data['descriptionEn'] ?? '')), 0, 3000, 'UTF-8'),
            'categoryId' => $matchedCat['id'] ?? null,
            'categoryNameAr' => $matchedCat['nameAr'] ?? null,
            'categoryNameEn' => $matchedCat['nameEn'] ?? null,
            'subcategoryId' => $matchedSub['id'] ?? null,
            'subcategoryNameAr' => $matchedSub['nameAr'] ?? null,
            'subcategoryNameEn' => $matchedSub['nameEn'] ?? null,
            'pricingModel' => $pricingModel,
            'priceAmount' => $safePrice,
            'currencyCode' => $currency,
            'pricingUnit' => isset($data['pricingUnit']) && is_string($data['pricingUnit']) ? mb_substr(trim($data['pricingUnit']), 0, 60, 'UTF-8') : null,
            'deliveryType' => $deliveryType,
            'city' => isset($data['city']) && is_string($data['city']) && trim($data['city']) !== ''
                ? mb_substr(trim($data['city']), 0, 80, 'UTF-8')
                : (! empty($input['providerCity']) ? trim((string) $input['providerCity']) : null),
            'area' => isset($data['area']) && is_string($data['area']) && trim($data['area']) !== ''
                ? mb_substr(trim($data['area']), 0, 100, 'UTF-8')
                : (! empty($input['providerArea']) ? trim((string) $input['providerArea']) : null),
            'specialization' => isset($data['specialization']) && is_string($data['specialization']) ? mb_substr(trim($data['specialization']), 0, 120, 'UTF-8') : null,
            'keywords' => $this->cleanStringList($data['keywords'] ?? [], 10, 60),
            'missingInfoHints' => $this->cleanStringList($data['missingInfoHints'] ?? [], 8, 200),
            'confidence' => $this->clampConfidence($data['confidence'] ?? 0.75),
            'needsClarification' => (bool) ($data['needsClarification'] ?? false),
            'clarificationQuestion' => isset($data['clarificationQuestion']) && is_string($data['clarificationQuestion'])
                ? mb_substr(trim($data['clarificationQuestion']), 0, 260, 'UTF-8')
                : null,
            'source' => 'ai',
        ];
    }

    /**
     * 2. Provider Category Mismatch Detection (`POST /api/v1/ai/provider/category-check`)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function categoryCheck(string $actorId, array $input): array
    {
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $this->requireOwnedProviderProfile($actorId);

        $titleAr = AiSecurity::sanitizeUserInput((string) ($input['titleAr'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceTitleChars']);
        $titleEn = AiSecurity::sanitizeUserInput((string) ($input['titleEn'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceTitleChars']);
        $descAr = AiSecurity::sanitizeUserInput((string) ($input['descriptionAr'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceDescriptionChars']);
        $descEn = AiSecurity::sanitizeUserInput((string) ($input['descriptionEn'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceDescriptionChars']);

        $combined = implode("\n", array_filter([$titleAr, $titleEn, $descAr, $descEn]));
        if (mb_strlen($combined, 'UTF-8') < 8) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Service title or description is too short to evaluate category alignment.');
        }
        AiSecurity::assertSafeUserText($combined, 'Prompt injection detected in category check input.');

        $selectedKey = trim((string) ($input['selectedCategoryId'] ?? ''));
        $categories = $this->catalog->getActiveCategoriesWithSubcategories();
        $selectedCat = null;
        foreach ($categories as $c) {
            if ($c['id'] === $selectedKey || $c['slug'] === $selectedKey) {
                $selectedCat = $c;
                break;
            }
        }
        if ($selectedCat === null) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Selected category does not exist in active platform categories.');
        }

        $this->assertAiEnabledAndWithinBudget();

        $systemPrompt = implode("\n\n", [
            'You are the Dalilak Category Verification Auditor.',
            AiSecurity::CORE_SECURITY_PREAMBLE,
            AiSecurity::JSON_OUTPUT_RULE,
            'AVAILABLE REAL PLATFORM CATEGORIES & SUBCATEGORIES (NEVER invent any category or slug outside this list):',
            $this->serializeTaxonomy($categories),
            'Return JSON: { isMismatch, suggestedCategorySlug, suggestedSubcategorySlug, confidence, reasonAr, reasonEn, needsClarification, clarificationQuestionAr, clarificationQuestionEn }.',
        ]);

        $userPrompt = implode("\n", [
            "Selected category slug: {$selectedCat['slug']} ({$selectedCat['nameAr']} / {$selectedCat['nameEn']})",
            AiSecurity::wrapUntrustedUserContent('service_content', $combined),
        ]);

        $completion = $this->callStructuredJson(
            feature: 'category_check',
            actorId: $actorId,
            locale: $locale,
            systemPrompt: $systemPrompt,
            userPrompt: $userPrompt,
            maxTokens: 600,
        );

        $data = $completion['data'];
        $confidence = $this->clampConfidence($data['confidence'] ?? 0.0);
        [$suggestedCat, $suggestedSub] = $this->resolveVerifiedTaxonomy(
            $categories,
            isset($data['suggestedCategorySlug']) && is_string($data['suggestedCategorySlug']) ? $data['suggestedCategorySlug'] : null,
            isset($data['suggestedSubcategorySlug']) && is_string($data['suggestedSubcategorySlug']) ? $data['suggestedSubcategorySlug'] : null,
        );

        $rawMismatch = (bool) ($data['isMismatch'] ?? false);
        $finalMismatch = $rawMismatch
            && $confidence >= 0.65
            && $suggestedCat !== null
            && $suggestedCat['id'] !== $selectedCat['id'];

        $reason = $locale === 'ar'
            ? trim((string) ($data['reasonAr'] ?? $data['reasonEn'] ?? ''))
            : trim((string) ($data['reasonEn'] ?? $data['reasonAr'] ?? ''));

        $clarification = $locale === 'ar'
            ? ($data['clarificationQuestionAr'] ?? null)
            : ($data['clarificationQuestionEn'] ?? null);

        $this->usage->recordUsageLog([
            'userId' => $actorId,
            'actorScope' => 'provider',
            'feature' => 'category_check',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $completion['usage'],
            'metadata' => ['isMismatch' => $finalMismatch, 'confidence' => $confidence],
        ]);

        return [
            'isMismatch' => $finalMismatch,
            'confidence' => $confidence,
            'selectedCategoryId' => $selectedCat['id'],
            'selectedCategoryNameAr' => $selectedCat['nameAr'],
            'selectedCategoryNameEn' => $selectedCat['nameEn'],
            'suggestedCategoryId' => $finalMismatch ? ($suggestedCat['id'] ?? null) : null,
            'suggestedCategoryNameAr' => $finalMismatch ? ($suggestedCat['nameAr'] ?? null) : null,
            'suggestedCategoryNameEn' => $finalMismatch ? ($suggestedCat['nameEn'] ?? null) : null,
            'suggestedSubcategoryId' => $finalMismatch ? ($suggestedSub['id'] ?? null) : null,
            'suggestedSubcategoryNameAr' => $finalMismatch ? ($suggestedSub['nameAr'] ?? null) : null,
            'suggestedSubcategoryNameEn' => $finalMismatch ? ($suggestedSub['nameEn'] ?? null) : null,
            'reason' => $reason,
            'needsClarification' => (bool) ($data['needsClarification'] ?? false) || (! $finalMismatch && $confidence < 0.65),
            'clarificationQuestion' => is_string($clarification) && trim($clarification) !== '' ? trim($clarification) : null,
            'source' => 'ai',
        ];
    }

    /**
     * 3. Provider Contextual Writing & Description Refinement (`POST /api/v1/ai/provider/refine-description`)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function refineDescription(string $actorId, array $input): array
    {
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $action = in_array($input['action'] ?? null, self::DESCRIPTION_REFINE_ACTIONS, true)
            ? (string) $input['action']
            : null;
        if ($action === null) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Unsupported description writing action.');
        }

        $fieldType = array_key_exists((string) ($input['fieldType'] ?? 'service_description'), self::WRITING_FIELD_MAX_CHARS)
            ? (string) ($input['fieldType'] ?? 'service_description')
            : 'service_description';
        $targetLanguage = ($input['targetLanguage'] ?? 'ar') === 'en' ? 'en' : 'ar';

        $fieldMax = self::WRITING_FIELD_MAX_CHARS[$fieldType];
        $reqMax = isset($input['maxChars']) && is_numeric($input['maxChars'])
            ? max(80, min(3000, (int) $input['maxChars']))
            : $fieldMax;
        $effectiveMaxChars = min($reqMax, $fieldMax);

        $rawDesc = (string) ($input['currentDescription'] ?? '');
        if (mb_strlen($rawDesc, 'UTF-8') > AiConfig::INPUT_LIMITS['maxServiceDescriptionChars']) {
            throw new AiServiceException('AI_INPUT_TOO_LONG', 'Description exceeds maximum allowed characters.');
        }

        $cleanDesc = AiSecurity::sanitizeUserInput($rawDesc, AiConfig::INPUT_LIMITS['maxServiceDescriptionChars']);
        $cleanCounterpart = AiSecurity::sanitizeUserInput((string) ($input['counterpartText'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceDescriptionChars']);
        $cleanPrompt = AiSecurity::sanitizeUserInput((string) ($input['userPrompt'] ?? ''), 600);
        $cleanTitle = AiSecurity::sanitizeUserInput((string) ($input['currentTitle'] ?? ''), AiConfig::INPUT_LIMITS['maxServiceTitleChars']);
        $cleanCat = AiSecurity::sanitizeUserInput((string) ($input['categoryName'] ?? ''), 120);
        $cleanSub = AiSecurity::sanitizeUserInput((string) ($input['subcategoryName'] ?? ''), 120);
        $cleanSpec = AiSecurity::sanitizeUserInput((string) ($input['specialization'] ?? ''), 120);
        $cleanSkills = $this->cleanStringList($input['skills'] ?? [], 25, 60);
        $cleanCity = AiSecurity::sanitizeUserInput((string) ($input['city'] ?? ''), 80);
        $cleanPricing = AiSecurity::sanitizeUserInput((string) ($input['pricingSummary'] ?? ''), 120);

        if (! $this->hasSufficientWritingContext(
            $action,
            $cleanDesc,
            $cleanCounterpart,
            $cleanPrompt,
            $cleanTitle,
            $cleanCat,
            $cleanSub,
            $cleanSpec,
            $cleanSkills,
        )) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Insufficient context for writing assistant action.');
        }

        AiSecurity::assertSafeUserText(
            implode("\n", array_filter([
                $cleanTitle, $cleanDesc, $cleanCounterpart, $cleanPrompt,
                $cleanCat, $cleanSub, $cleanSpec, implode(', ', $cleanSkills), $cleanCity, $cleanPricing,
            ])),
            'Prompt injection pattern detected in writing assistant input.',
        );

        $this->assertAiEnabledAndWithinBudget();

        $targetLangName = $targetLanguage === 'ar'
            ? 'Arabic (clear, natural Modern Standard Arabic)'
            : 'English (clear, natural professional English)';

        $systemPrompt = implode("\n\n", [
            "You are the Dalilak Contextual AI Writing Assistant helping a service provider write a {$fieldType}.",
            AiSecurity::CORE_SECURITY_PREAMBLE,
            AiSecurity::JSON_OUTPUT_RULE,
            "FIELD TYPE: {$fieldType} (strict maximum length: {$effectiveMaxChars} characters).",
            "ACTION: {$action}.",
            "REQUIRED OUTPUT LANGUAGE: Write `refinedText`, `highlights`, and `suggestedTitles` STRICTLY in {$targetLangName}.",
            'SUMMARY LANGUAGE: Write `summaryOfChanges` briefly in '.($locale === 'ar' ? 'Arabic' : 'English').'.',
            'STRICT TRUTHFULNESS: NEVER invent qualifications, degrees, certificates, employers, clients, awards, or statistics.',
            'Return JSON: { refinedText, highlights, suggestedTitles, summaryOfChanges }.',
        ]);

        $userParts = [
            "Action: {$action} | Field: {$fieldType} | Target language: {$targetLanguage} | Max chars: {$effectiveMaxChars}",
        ];
        if ($cleanTitle !== '') {
            $userParts[] = AiSecurity::wrapUntrustedUserContent('current_title', $cleanTitle);
        }
        if ($cleanDesc !== '') {
            $userParts[] = AiSecurity::wrapUntrustedUserContent('current_text', $cleanDesc);
        }
        if ($cleanCounterpart !== '') {
            $userParts[] = AiSecurity::wrapUntrustedUserContent('counterpart_text', $cleanCounterpart);
        }
        if ($cleanPrompt !== '') {
            $userParts[] = AiSecurity::wrapUntrustedUserContent('provider_brief', $cleanPrompt);
        }
        $contextMeta = array_filter([
            'category' => $cleanCat,
            'subcategory' => $cleanSub,
            'specialization' => $cleanSpec,
            'skills' => $cleanSkills !== [] ? $cleanSkills : null,
            'city' => $cleanCity,
            'pricing' => $cleanPricing,
        ], static fn ($v): bool => $v !== '' && $v !== null);
        if ($contextMeta !== []) {
            $userParts[] = AiSecurity::wrapUntrustedUserContent('form_context', json_encode($contextMeta, JSON_UNESCAPED_UNICODE) ?: '{}');
        }

        $completion = $this->callStructuredJson(
            feature: 'description_refine',
            actorId: $actorId,
            locale: $locale,
            systemPrompt: $systemPrompt,
            userPrompt: implode("\n", $userParts),
            maxTokens: 1100,
        );

        $data = $completion['data'];
        $refinedRaw = trim((string) ($data['refinedText'] ?? ''));
        $refinedClamped = $refinedRaw !== '' ? $this->clampToLimit($refinedRaw, $effectiveMaxChars) : '';
        $highlights = $this->cleanStringList($data['highlights'] ?? [], 8, 180);
        $titles = $this->cleanStringList($data['suggestedTitles'] ?? [], 5, 160);
        $summary = mb_substr(trim((string) ($data['summaryOfChanges'] ?? '')), 0, 300, 'UTF-8');

        if ($refinedClamped === '' && $highlights === [] && $titles === []) {
            throw new AiServiceException('AI_SCHEMA_VALIDATION_FAILED', 'Writing assistant returned empty output.', null, null, null, $completion['usage']);
        }

        $this->usage->recordUsageLog([
            'userId' => $actorId,
            'actorScope' => 'provider',
            'feature' => 'description_refine',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $completion['usage'],
            'metadata' => ['action' => $action, 'fieldType' => $fieldType, 'targetLanguage' => $targetLanguage],
        ]);

        return [
            'action' => $action,
            'fieldType' => $fieldType,
            'targetLanguage' => $targetLanguage,
            'originalText' => $cleanDesc,
            'refinedText' => $refinedClamped,
            'highlights' => $highlights,
            'suggestedTitles' => $titles,
            'summaryOfChanges' => $summary,
            'source' => 'ai',
        ];
    }

    /**
     * 4. Provider Profile Improvement (`POST /api/v1/ai/provider/profile-improve`)
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function profileImprove(string $actorId, array $input): array
    {
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';

        $displayName = AiSecurity::sanitizeUserInput((string) ($input['displayName'] ?? ''), 120);
        $primaryCat = AiSecurity::sanitizeUserInput((string) ($input['primaryCategoryName'] ?? ''), 120);
        $spec = AiSecurity::sanitizeUserInput((string) ($input['primarySpecialization'] ?? ''), 120);
        $headlineAr = AiSecurity::sanitizeUserInput((string) ($input['headlineAr'] ?? ''), 200);
        $headlineEn = AiSecurity::sanitizeUserInput((string) ($input['headlineEn'] ?? ''), 200);
        $bioAr = AiSecurity::sanitizeUserInput((string) ($input['bioAr'] ?? ''), AiConfig::INPUT_LIMITS['maxProfileBioChars']);
        $bioEn = AiSecurity::sanitizeUserInput((string) ($input['bioEn'] ?? ''), AiConfig::INPUT_LIMITS['maxProfileBioChars']);
        $expSummary = AiSecurity::sanitizeUserInput((string) ($input['experienceSummary'] ?? ''), 1500);
        $years = max(0, min(70, (int) ($input['yearsOfExperience'] ?? 0)));
        $skills = $this->cleanStringList($input['skills'] ?? [], 20, 60);
        $city = AiSecurity::sanitizeUserInput((string) ($input['city'] ?? ''), 80);
        $area = AiSecurity::sanitizeUserInput((string) ($input['area'] ?? ''), 100);
        $qualsCount = max(0, min(100, (int) ($input['qualificationsCount'] ?? 0)));

        $combined = implode("\n", array_filter([$spec, $headlineAr, $headlineEn, $bioAr, $bioEn, $expSummary, implode(', ', $skills)]));
        if (mb_strlen(trim($combined), 'UTF-8') < 4) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Please provide at least your specialization or a short bio first.');
        }
        AiSecurity::assertSafeUserText($combined, 'Prompt injection detected in profile improvement input.');

        $this->assertAiEnabledAndWithinBudget();

        $systemPrompt = implode("\n\n", [
            'You are the Dalilak AI Provider Profile Advisor.',
            AiSecurity::CORE_SECURITY_PREAMBLE,
            AiSecurity::JSON_OUTPUT_RULE,
            "TASK:\n- Improve the provider's Arabic/English headline, bio, experience summary, and organize their skills based ONLY on facts provided.\n- Identify real `missingFields` and practical `clarityTips` in the user's locale.\n- STRICTLY FORBIDDEN: Never invent academic degrees, certificates, employers, clients, awards, or extra years of experience.\nReturn JSON: { headlineAr, headlineEn, bioAr, bioEn, experienceSummary, organizedSkills, missingFields, clarityTips }.",
        ]);

        $snapshot = json_encode([
            'displayName' => $displayName,
            'primaryCategoryName' => $primaryCat,
            'primarySpecialization' => $spec,
            'headlineAr' => $headlineAr,
            'headlineEn' => $headlineEn,
            'bioAr' => $bioAr,
            'bioEn' => $bioEn,
            'experienceSummary' => $expSummary,
            'yearsOfExperience' => $years,
            'skills' => $skills,
            'city' => $city,
            'area' => $area,
            'qualificationsCount' => $qualsCount,
        ], JSON_UNESCAPED_UNICODE) ?: '{}';

        $completion = $this->callStructuredJson(
            feature: 'profile_improve',
            actorId: $actorId,
            locale: $locale,
            systemPrompt: $systemPrompt,
            userPrompt: "Locale: {$locale}\n".AiSecurity::wrapUntrustedUserContent('provider_profile', $snapshot),
            maxTokens: 1100,
        );

        $data = $completion['data'];

        $this->usage->recordUsageLog([
            'userId' => $actorId,
            'actorScope' => 'provider',
            'feature' => 'profile_improve',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $completion['usage'],
        ]);

        return [
            'headlineAr' => $this->nullableTrimmed($data['headlineAr'] ?? null, 140),
            'headlineEn' => $this->nullableTrimmed($data['headlineEn'] ?? null, 140),
            'bioAr' => $this->nullableTrimmed($data['bioAr'] ?? null, 2000),
            'bioEn' => $this->nullableTrimmed($data['bioEn'] ?? null, 2000),
            'experienceSummary' => $this->nullableTrimmed($data['experienceSummary'] ?? null, 1000),
            'organizedSkills' => $this->cleanStringList($data['organizedSkills'] ?? [], 15, 60),
            'missingFields' => $this->cleanStringList($data['missingFields'] ?? [], 8, 180),
            'clarityTips' => $this->cleanStringList($data['clarityTips'] ?? [], 6, 220),
            'source' => 'ai',
        ];
    }

    /**
     * 5. Provider Customer Reply Suggestion (`POST /api/v1/ai/provider/suggest-reply`)
     *
     * Enforces strict ownership validation of `requestId` and/or `serviceId` inside
     * `ActorContext::runAs($actorId)` (`dalilak_member` RLS) -> 403 `AI_FORBIDDEN` on IDOR!
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function suggestReply(string $actorId, array $input): array
    {
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $provider = $this->requireOwnedProviderProfile($actorId);
        $providerId = (string) $provider->id;

        $rawInquiry = (string) ($input['customerMessage'] ?? '');
        if (mb_strlen($rawInquiry, 'UTF-8') > AiConfig::INPUT_LIMITS['maxCustomerInquiryChars']) {
            throw new AiServiceException('AI_INPUT_TOO_LONG', 'Customer inquiry exceeds maximum length.');
        }
        $cleanInquiry = AiSecurity::sanitizeUserInput($rawInquiry, AiConfig::INPUT_LIMITS['maxCustomerInquiryChars']);
        if (mb_strlen($cleanInquiry, 'UTF-8') < 3) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Customer message must be at least 3 characters.');
        }
        AiSecurity::assertSafeUserText($cleanInquiry, 'Prompt injection detected in customer inquiry.');

        $tone = in_array($input['tone'] ?? null, ['professional', 'friendly', 'concise'], true)
            ? (string) $input['tone']
            : 'professional';

        $requestId = isset($input['requestId']) && is_string($input['requestId']) && trim($input['requestId']) !== ''
            ? trim($input['requestId'])
            : null;
        $serviceId = isset($input['serviceId']) && is_string($input['serviceId']) && trim($input['serviceId']) !== ''
            ? trim($input['serviceId'])
            : null;

        if ($requestId !== null && ! $this->isUuid($requestId)) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Invalid requestId UUID.');
        }
        if ($serviceId !== null && ! $this->isUuid($serviceId)) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Invalid serviceId UUID.');
        }

        // Verify ownership strictly under RLS (`ActorContext::runAs`) — prevents cross-provider IDOR
        $verifiedContext = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($providerId, $requestId, $serviceId): array {
            $reqRow = null;
            if ($requestId !== null) {
                $reqRow = $conn->table('service_requests')
                    ->where('id', $requestId)
                    ->where('provider_id', $providerId)
                    ->first(['id', 'service_id', 'status', 'title', 'delivery_type', 'location']);
                if ($reqRow === null) {
                    throw new AiServiceException('AI_FORBIDDEN', 'You do not have access to this service request.', 403);
                }
            }

            $targetServiceId = $serviceId ?? ($reqRow !== null ? (string) $reqRow->service_id : null);
            $svcRow = null;
            if ($targetServiceId !== null) {
                $svcRow = $conn->table('services')
                    ->where('id', $targetServiceId)
                    ->where('provider_id', $providerId)
                    ->first(['id', 'title_ar', 'title_en', 'description_ar', 'pricing_model', 'price_amount', 'currency_code', 'pricing_unit', 'delivery_type', 'city', 'area']);
                if ($svcRow === null) {
                    throw new AiServiceException('AI_FORBIDDEN', 'You do not have access to this service.', 403);
                }
            }

            return ['request' => $reqRow, 'service' => $svcRow];
        });

        $this->assertAiEnabledAndWithinBudget();

        $svcRow = $verifiedContext['service'];
        $reqRow = $verifiedContext['request'];

        $realFacts = [
            'providerName' => (string) $provider->display_name,
            'city' => $provider->city,
            'deliveryPreference' => $provider->delivery_preference,
            'isAvailable' => (bool) $provider->is_available,
        ];
        if ($svcRow !== null) {
            $realFacts['serviceTitleAr'] = (string) $svcRow->title_ar;
            $realFacts['serviceTitleEn'] = $svcRow->title_en;
            $realFacts['pricingModel'] = (string) $svcRow->pricing_model;
            $realFacts['priceAmount'] = $svcRow->price_amount !== null ? (float) $svcRow->price_amount : null;
            $realFacts['currencyCode'] = (string) $svcRow->currency_code;
            $realFacts['pricingUnit'] = $svcRow->pricing_unit;
            $realFacts['deliveryType'] = $svcRow->delivery_type;
            $realFacts['serviceCity'] = $svcRow->city;
        }
        if ($reqRow !== null) {
            $realFacts['requestStatus'] = (string) $reqRow->status;
            $realFacts['requestTitle'] = (string) $reqRow->title;
        }

        $systemPrompt = implode("\n\n", [
            'You are the Dalilak AI Provider Reply Assistant helping a verified marketplace provider write an accurate, polite reply to a customer inquiry.',
            AiSecurity::CORE_SECURITY_PREAMBLE,
            AiSecurity::JSON_OUTPUT_RULE,
            "TONE: {$tone}. LANGUAGE: ".($locale === 'ar' ? 'Arabic' : 'English').'.',
            'STRICT GROUNDING: Quote ONLY the verified facts provided in VERIFIED_SERVICE_FACTS. NEVER promise unstated discounts, turnaround times, or guarantees.',
            'Return JSON: { suggestedReply, usedFacts, missingDetailsNote }.',
        ]);

        $userPrompt = implode("\n", [
            'VERIFIED_SERVICE_FACTS: '.(json_encode($realFacts, JSON_UNESCAPED_UNICODE) ?: '{}'),
            AiSecurity::wrapUntrustedUserContent('customer_inquiry', $cleanInquiry),
        ]);

        $completion = $this->callStructuredJson(
            feature: 'reply_suggest',
            actorId: $actorId,
            locale: $locale,
            systemPrompt: $systemPrompt,
            userPrompt: $userPrompt,
            maxTokens: 700,
        );

        $data = $completion['data'];
        $suggestedReply = trim((string) ($data['suggestedReply'] ?? ''));
        if (mb_strlen($suggestedReply, 'UTF-8') < 5) {
            throw new AiServiceException('AI_SCHEMA_VALIDATION_FAILED', 'Reply suggestion output is empty or invalid.', null, null, null, $completion['usage']);
        }

        $this->usage->recordUsageLog([
            'userId' => $actorId,
            'actorScope' => 'provider',
            'feature' => 'reply_suggest',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $completion['usage'],
            'metadata' => ['tone' => $tone, 'hasService' => $svcRow !== null, 'hasRequest' => $reqRow !== null],
        ]);

        return [
            'suggestedReply' => mb_substr($suggestedReply, 0, 1500, 'UTF-8'),
            'usedFacts' => $this->cleanStringList($data['usedFacts'] ?? [], 8, 180),
            'missingDetailsNote' => $this->nullableTrimmed($data['missingDetailsNote'] ?? null, 260),
            'serviceTitle' => $svcRow !== null
                ? ($locale === 'ar' ? (string) $svcRow->title_ar : (string) ($svcRow->title_en ?: $svcRow->title_ar))
                : null,
            'source' => 'ai',
        ];
    }

    private function assertAiEnabledAndWithinBudget(): void
    {
        if (! AiConfig::isConfigured()) {
            throw new AiServiceException('AI_NOT_CONFIGURED', 'AI provider credentials are not configured on this server.');
        }

        $budget = $this->usage->checkDailyBudget();
        if (! $budget['withinBudget']) {
            throw new AiServiceException('AI_BUDGET_EXCEEDED', 'Daily AI budget exceeded.');
        }
    }

    /**
     * @return array{data: array<string, mixed>, usage: array<string, mixed>}
     */
    private function callStructuredJson(
        string $feature,
        string $actorId,
        string $locale,
        string $systemPrompt,
        string $userPrompt,
        int $maxTokens,
    ): array {
        try {
            $res = $this->transport->chat([
                'feature' => $feature,
                'messages' => [
                    ['role' => 'system', 'content' => $systemPrompt],
                    ['role' => 'user', 'content' => $userPrompt],
                ],
                'temperature' => 0.25,
                'maxTokens' => $maxTokens,
                'jsonMode' => true,
                'locale' => $locale,
            ]);

            $jsonStr = AiSecurity::extractJsonFromAiOutput($res['content']);
            $decoded = json_decode($jsonStr, true);
            if (! is_array($decoded)) {
                throw new AiServiceException('AI_INVALID_JSON', 'AI returned malformed JSON payload.', null, null, null, $res['usage']);
            }

            return ['data' => $decoded, 'usage' => $res['usage']];
        } catch (AiServiceException $e) {
            $this->usage->recordUsageLog([
                'userId' => $actorId,
                'actorScope' => 'provider',
                'feature' => $feature,
                'status' => match ($e->errorCode) {
                    'AI_TIMEOUT' => 'timeout',
                    'AI_INVALID_JSON', 'AI_SCHEMA_VALIDATION_FAILED' => 'invalid_output',
                    'AI_RATE_LIMITED', 'AI_UPSTREAM_RATE_LIMITED' => 'rate_limited',
                    default => 'error',
                },
                'locale' => $locale,
                'usage' => $e->usage,
                'metadata' => ['errorCode' => $e->errorCode],
            ]);
            throw $e;
        }
    }

    private function requireOwnedProviderProfile(string $actorId): object
    {
        $row = ActorContext::runAs($actorId, static fn (ConnectionInterface $conn): ?object => $conn->table('provider_profiles')
            ->where('user_id', $actorId)
            ->first(['id', 'user_id', 'display_name', 'city', 'area', 'delivery_preference', 'is_available', 'primary_specialization']));

        if ($row === null) {
            throw new AiServiceException('AI_FORBIDDEN', 'An active provider profile is required for this AI action.', 403);
        }

        return $row;
    }

    /** @param  array<int, array<string, mixed>>  $categories */
    private function serializeTaxonomy(array $categories): string
    {
        return json_encode(array_map(static fn (array $c): array => [
            'slug' => $c['slug'],
            'nameAr' => $c['nameAr'],
            'nameEn' => $c['nameEn'],
            'subcategories' => array_map(static fn (array $s): array => [
                'slug' => $s['slug'],
                'nameAr' => $s['nameAr'],
                'nameEn' => $s['nameEn'],
            ], (array) ($c['subcategories'] ?? [])),
        ], $categories), JSON_UNESCAPED_UNICODE) ?: '[]';
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array{0: array<string, mixed>|null, 1: array<string, mixed>|null}
     */
    private function resolveVerifiedTaxonomy(array $categories, ?string $categorySlug, ?string $subcategorySlug): array
    {
        $catSlug = $categorySlug !== null ? strtolower(trim($categorySlug)) : null;
        $subSlug = $subcategorySlug !== null ? strtolower(trim($subcategorySlug)) : null;

        $matchedCat = null;
        $matchedSub = null;

        foreach ($categories as $c) {
            if ($catSlug !== null && strtolower((string) $c['slug']) === $catSlug) {
                $matchedCat = $c;
                if ($subSlug !== null) {
                    foreach ((array) ($c['subcategories'] ?? []) as $s) {
                        if (strtolower((string) $s['slug']) === $subSlug) {
                            $matchedSub = $s;
                            break;
                        }
                    }
                }
                break;
            }
        }

        return [$matchedCat, $matchedSub];
    }

    /** @param  array<int, string>  $skills */
    private function hasSufficientWritingContext(
        string $action,
        string $desc,
        string $counterpart,
        string $prompt,
        string $title,
        string $cat,
        string $sub,
        string $spec,
        array $skills,
    ): bool {
        if ($action === 'translate') {
            return mb_strlen($desc, 'UTF-8') >= 3 || mb_strlen($counterpart, 'UTF-8') >= 3;
        }
        if ($action === 'generate') {
            return mb_strlen($prompt, 'UTF-8') >= 5
                || mb_strlen($desc, 'UTF-8') >= 8
                || mb_strlen($counterpart, 'UTF-8') >= 10
                || mb_strlen($title, 'UTF-8') >= 3
                || mb_strlen($spec, 'UTF-8') >= 2
                || (count($skills) >= 1 && ($cat !== '' || $sub !== ''))
                || count($skills) >= 2;
        }

        return mb_strlen($desc, 'UTF-8') >= 5;
    }

    private function clampToLimit(string $text, int $maxChars): string
    {
        $trimmed = trim($text);
        if (mb_strlen($trimmed, 'UTF-8') <= $maxChars) {
            return $trimmed;
        }

        $sliced = mb_substr($trimmed, 0, $maxChars, 'UTF-8');
        $minBreak = (int) floor($maxChars * 0.7);
        $bestBreak = -1;
        foreach (['.', '؟', '!', "\n"] as $sep) {
            $pos = mb_strrpos($sliced, $sep, 0, 'UTF-8');
            if ($pos !== false && $pos > $bestBreak) {
                $bestBreak = $pos;
            }
        }
        if ($bestBreak >= $minBreak) {
            return trim(mb_substr($sliced, 0, $bestBreak + 1, 'UTF-8'));
        }
        $lastSpace = mb_strrpos($sliced, ' ', 0, 'UTF-8');
        if ($lastSpace !== false && $lastSpace >= $minBreak) {
            return trim(mb_substr($sliced, 0, $lastSpace, 'UTF-8'));
        }

        return trim($sliced);
    }

    /**
     * @param  mixed  $items
     * @return array<int, string>
     */
    private function cleanStringList(mixed $items, int $maxItems, int $maxLen): array
    {
        if (! is_array($items)) {
            return [];
        }
        $out = [];
        foreach ($items as $item) {
            if (! is_string($item)) {
                continue;
            }
            $clean = AiSecurity::sanitizeUserInput($item, $maxLen);
            if ($clean !== '') {
                $out[] = $clean;
            }
            if (count($out) >= $maxItems) {
                break;
            }
        }

        return array_values(array_unique($out));
    }

    private function nullableTrimmed(mixed $val, int $maxLen): ?string
    {
        if (! is_string($val)) {
            return null;
        }
        $t = trim($val);

        return $t !== '' ? mb_substr($t, 0, $maxLen, 'UTF-8') : null;
    }

    private function clampConfidence(mixed $val): float
    {
        if (! is_numeric($val)) {
            return 0.0;
        }

        return round(min(1.0, max(0.0, (float) $val)), 4);
    }

    private function isUuid(string $val): bool
    {
        return preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $val) === 1;
    }
}
