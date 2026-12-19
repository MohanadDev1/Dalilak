<?php

namespace App\Services;

use App\Support\Ai\AiConfig;
use App\Support\Ai\AiSecurity;
use App\Support\Ai\AiServiceException;
use App\Support\Ai\AiTransportInterface;
use App\Support\Ai\AiUsageService;
use App\Support\SearchNormalizer;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PDOException;
use Throwable;

/**
 * Authoritative R09 Marketplace Recommendation & Re-Ranking Engine (`F-069`).
 *
 * Strictly reuses R03 `MarketplaceSearchService` & `PublicCatalogService` visibility rules
 * (`services.status = 'published'`, `services.is_active = true`, `provider_profiles.is_published = true`,
 * `profiles.is_active = true`, Yemeni city aliases, remote-without-city).
 *
 * Security & Grounding Invariants:
 * - Zero fabricated providers, services, prices, ratings, or badges (`isSponsored: false`).
 * - Database failures ALWAYS propagate as `AI_DATABASE_ERROR` (HTTP 503), NEVER masked as `no_results`.
 * - Optional OpenRouter LLM re-ranking executes ONLY when `AI_API_KEY` is configured and within
 *   daily budget; strictly rejects any hallucinated ID absent from the real DB candidate set;
 *   degrades deterministically to real PostgreSQL-scored ranking when AI key is absent.
 */
final class AiRecommendationService
{
    public const DEFAULT_WEIGHTS = [
        'serviceRelevance' => 0.26,
        'specializationSkills' => 0.16,
        'locationFit' => 0.14,
        'deliveryFit' => 0.10,
        'ratingBayesian' => 0.10,
        'verificationStatus' => 0.06,
        'profileCompleteness' => 0.05,
        'realDemand' => 0.05,
        'budgetFit' => 0.05,
        'availability' => 0.03,
    ];

    public const BAYESIAN_PRIOR_MEAN = 3.5;

    public const BAYESIAN_PRIOR_WEIGHT = 5;

    public const HIGH_DEMAND_THRESHOLDS = [
        'minTotalRequests' => 3,
        'minCompletedRequests' => 1,
        'minRecentRequests30d' => 2,
    ];

    public function __construct(
        private readonly MarketplaceSearchService $search,
        private readonly PublicCatalogService $catalog,
        private readonly AiTransportInterface $transport,
        private readonly AiUsageService $usage,
    ) {}

    /**
     * Executes grounded candidate retrieval, 10-factor Bayesian ranking, and optional LLM re-ranking.
     *
     * @param  array<string, mixed>  $criteria
     * @return array<string, mixed>
     */
    public function recommend(
        array $criteria,
        string $locale = 'ar',
        bool $allowLlmRerank = true,
        ?string $actorId = null,
        string $actorScope = 'guest',
    ): array {
        $lang = $locale === 'en' ? 'en' : 'ar';
        $queryText = AiSecurity::sanitizeUserInput((string) ($criteria['queryText'] ?? ''), 300);
        if ($queryText !== '') {
            AiSecurity::assertSafeUserText($queryText, 'Unsafe recommendation query blocked.');
        }

        $keywords = [];
        foreach ((array) ($criteria['keywords'] ?? []) as $kw) {
            if (! is_string($kw)) {
                continue;
            }
            $cleanKw = AiSecurity::sanitizeUserInput($kw, 60);
            if ($cleanKw !== '') {
                AiSecurity::assertSafeUserText($cleanKw, 'Unsafe keyword blocked.');
                $keywords[] = $cleanKw;
            }
        }
        $keywords = array_values(array_slice(array_unique($keywords), 0, 10));

        $categorySlug = $this->cleanNullableString($criteria['categorySlug'] ?? null, 120);
        $subcategorySlug = $this->cleanNullableString($criteria['subcategorySlug'] ?? null, 120);
        $rawDelivery = $criteria['deliveryType'] ?? null;
        $deliveryType = in_array($rawDelivery, ['in_person', 'remote', 'both'], true) ? (string) $rawDelivery : null;
        $city = $this->cleanNullableString($criteria['city'] ?? null, 80);
        $area = $this->cleanNullableString($criteria['area'] ?? null, 100);
        $maxBudget = isset($criteria['maxBudget']) && is_numeric($criteria['maxBudget']) && (float) $criteria['maxBudget'] >= 0
            ? (float) $criteria['maxBudget']
            : null;
        $rawCur = $criteria['currencyCode'] ?? null;
        $currencyCode = in_array($rawCur, ['YER', 'USD', 'SAR'], true) ? (string) $rawCur : null;
        $limit = max(1, min(20, (int) ($criteria['limit'] ?? 8)));

        $normalizedCriteria = [
            'queryText' => $queryText,
            'categorySlug' => $categorySlug,
            'subcategorySlug' => $subcategorySlug,
            'keywords' => $keywords,
            'deliveryType' => $deliveryType,
            'city' => $city,
            'area' => $area,
            'maxBudget' => $maxBudget,
            'currencyCode' => $currencyCode,
            'limit' => $limit,
        ];

        $searchQuery = $this->composeEffectiveQuery($queryText, $keywords);
        $fingerprint = $this->buildCriteriaFingerprint($normalizedCriteria);
        $weights = $this->resolveEffectiveWeights($normalizedCriteria);

        try {
            // 1. Primary strict candidate lookup via authoritative R03 MarketplaceSearchService
            //    (exact same visibility, suspension, Arabic/English & city-alias rules!)
            $strictSearch = $this->search->search([
                'query' => $searchQuery,
                'scope' => 'services',
                'categorySlug' => $categorySlug,
                'subcategorySlug' => $subcategorySlug,
                'city' => $deliveryType === 'remote' ? null : $city,
                'area' => $deliveryType === 'remote' ? null : $area,
                'deliveryType' => $deliveryType,
                'maxPrice' => $maxBudget,
                'sort' => 'relevance',
                'page' => 1,
                'pageSize' => 36,
                'allowEmptyCriteria' => $searchQuery === '' && $categorySlug === null && $subcategorySlug === null,
            ], null);

            $candidateMap = [];
            $collectSearchEntries = static function (array $entries) use (&$candidateMap): void {
                foreach ($entries as $entry) {
                    if (! is_array($entry)) {
                        continue;
                    }
                    $svc = is_array($entry['service'] ?? null) ? $entry['service'] : $entry;
                    if (! empty($svc['id']) && ! isset($candidateMap[(string) $svc['id']])) {
                        if (isset($entry['averageRating'])) {
                            $svc['averageRating'] = $entry['averageRating'];
                        }
                        if (isset($entry['reviewCount'])) {
                            $svc['reviewCount'] = $entry['reviewCount'];
                        }
                        $candidateMap[(string) $svc['id']] = $svc;
                    }
                }
            };

            $collectSearchEntries((array) ($strictSearch['services'] ?? []));

            // 2. Broader near-match lookup when strict constraints filtered out candidates
            $hasRestrictiveFilters = $city !== null || $deliveryType !== null || $maxBudget !== null || $subcategorySlug !== null;
            if (count($candidateMap) < $limit && $hasRestrictiveFilters && ($searchQuery !== '' || $categorySlug !== null)) {
                $broadSearch = $this->search->search([
                    'query' => $searchQuery,
                    'scope' => 'services',
                    'categorySlug' => $categorySlug,
                    'sort' => 'relevance',
                    'page' => 1,
                    'pageSize' => 36,
                    'allowEmptyCriteria' => false,
                ], null);

                $collectSearchEntries((array) ($broadSearch['services'] ?? []));
            }

            // 3. Secondary keyword fallback if composite query returned zero matches
            if ($candidateMap === [] && $keywords !== [] && $queryText !== '') {
                $kwSearch = $this->search->search([
                    'query' => implode(' ', array_slice($keywords, 0, 4)),
                    'scope' => 'services',
                    'categorySlug' => $categorySlug,
                    'sort' => 'relevance',
                    'page' => 1,
                    'pageSize' => 24,
                    'allowEmptyCriteria' => false,
                ], null);

                $collectSearchEntries((array) ($kwSearch['services'] ?? []));
            }

            $candidates = array_values($candidateMap);
            if ($candidates === []) {
                return [
                    'searchId' => (string) Str::uuid(),
                    'criteriaFingerprint' => $fingerprint,
                    'matchStatus' => 'no_results',
                    'items' => [],
                    'exactCount' => 0,
                    'nearCount' => 0,
                    'totalCandidatesEvaluated' => 0,
                    'notice' => $lang === 'ar'
                        ? 'لم يتم العثور على خدمات منشورة مطابقة حالياً. جرّب توسيع معايير البحث أو تصفح الفئات المتاحة.'
                        : 'No matching published services were found right now. Try broadening your criteria or browsing available categories.',
                    'weightsUsed' => $weights,
                    'rerankedByAi' => false,
                ];
            }

            // 4. Hydrate real provider details + anonymized demand/completeness signals via `public.get_recommendation_signals`
            $serviceIds = array_values(array_unique(array_map(static fn (array $s): string => (string) $s['id'], $candidates)));
            $providerIds = array_values(array_unique(array_filter(array_map(static fn (array $s): string => (string) ($s['providerId'] ?? ($s['provider']['id'] ?? '')), $candidates))));

            $providerExtras = $this->fetchProviderExtras($providerIds);
            $signals = $this->fetchRecommendationSignals($serviceIds, $providerIds);
        } catch (AiServiceException $e) {
            throw $e;
        } catch (QueryException|PDOException $e) {
            throw new AiServiceException('AI_DATABASE_ERROR', 'Database failure querying marketplace recommendations: '.$e->getMessage());
        } catch (Throwable $e) {
            throw new AiServiceException('AI_DATABASE_ERROR', 'Unexpected database error in recommendation engine: '.$e->getMessage());
        }

        // 5. Score & rank every real DB candidate using the 10-factor Bayesian model
        $scored = [];
        foreach ($candidates as $svc) {
            $scored[] = $this->scoreCandidate($svc, $normalizedCriteria, $weights, $providerExtras, $signals);
        }

        // Sort: exact matches ahead of near matches, then descending totalScore, then deterministic ID tie-breaker
        usort($scored, static function (array $a, array $b): int {
            if ($a['matchTier'] !== $b['matchTier']) {
                return $a['matchTier'] === 'exact' ? -1 : 1;
            }
            if ($a['totalScore'] !== $b['totalScore']) {
                return $b['totalScore'] <=> $a['totalScore'];
            }

            return strcmp((string) $a['serviceId'], (string) $b['serviceId']);
        });

        $topItems = array_slice($scored, 0, $limit);
        $rerankedByAi = false;

        // 6. Optional bounded OpenRouter LLM re-ranking (ONLY when AI_API_KEY configured & within budget)
        if ($allowLlmRerank && count($topItems) >= 2 && AiConfig::isConfigured()) {
            $budget = $this->usage->checkDailyBudget();
            if ($budget['withinBudget']) {
                [$topItems, $rerankedByAi] = $this->tryOptionalLlmRerank(
                    $topItems,
                    $normalizedCriteria,
                    $lang,
                    $actorId,
                    $actorScope,
                );
            }
        }

        $exactCount = count(array_filter($topItems, static fn (array $item): bool => $item['matchTier'] === 'exact'));
        $nearCount = count($topItems) - $exactCount;
        $matchStatus = $exactCount > 0 ? 'exact' : ($nearCount > 0 ? 'near' : 'no_results');

        $notice = null;
        if ($matchStatus === 'near') {
            $notice = $lang === 'ar'
                ? 'لم تتطابق جميع الشروط حرفياً، وهذه أقرب الخدمات المتاحة فعلياً في المنصة مع توضيح الفروقات.'
                : 'No listing matched every constraint strictly; showing the closest real published matches with differences noted.';
        }

        return [
            'searchId' => (string) Str::uuid(),
            'criteriaFingerprint' => $fingerprint,
            'matchStatus' => $matchStatus,
            'items' => array_values($topItems),
            'exactCount' => $exactCount,
            'nearCount' => $nearCount,
            'totalCandidatesEvaluated' => count($candidates),
            'notice' => $notice,
            'weightsUsed' => $weights,
            'rerankedByAi' => $rerankedByAi,
        ];
    }

    /**
     * @param  array<int, string>  $serviceIds
     * @param  array<int, string>  $providerIds
     * @return array{services: array<string, array<string, int>>, providers: array<string, array<string, int>>}
     */
    private function fetchRecommendationSignals(array $serviceIds, array $providerIds): array
    {
        $out = ['services' => [], 'providers' => []];
        if ($serviceIds === [] && $providerIds === []) {
            return $out;
        }

        $svcLiteral = $this->toPgUuidArray(array_slice($serviceIds, 0, 100));
        $provLiteral = $this->toPgUuidArray(array_slice($providerIds, 0, 100));

        $raw = DB::connection('pgsql')->scalar(
            'SELECT public.get_recommendation_signals(?::uuid[], ?::uuid[])',
            [$svcLiteral, $provLiteral],
        );

        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (! is_array($decoded)) {
            return $out;
        }

        foreach ((array) ($decoded['services'] ?? []) as $s) {
            if (! is_array($s) || empty($s['service_id'])) {
                continue;
            }
            $out['services'][(string) $s['service_id']] = [
                'total' => max(0, (int) ($s['total_requests'] ?? 0)),
                'completed' => max(0, (int) ($s['completed_requests'] ?? 0)),
                'recent30d' => max(0, (int) ($s['recent_requests_30d'] ?? 0)),
            ];
        }

        foreach ((array) ($decoded['providers'] ?? []) as $p) {
            if (! is_array($p) || empty($p['provider_id'])) {
                continue;
            }
            $out['providers'][(string) $p['provider_id']] = [
                'total' => max(0, (int) ($p['total_requests'] ?? 0)),
                'completed' => max(0, (int) ($p['completed_requests'] ?? 0)),
                'recent30d' => max(0, (int) ($p['recent_requests_30d'] ?? 0)),
                'qualificationsCount' => max(0, (int) ($p['qualifications_count'] ?? 0)),
                'portfolioCount' => max(0, (int) ($p['portfolio_count'] ?? 0)),
            ];
        }

        return $out;
    }

    /**
     * @param  array<int, string>  $providerIds
     * @return array<string, array<string, mixed>>
     */
    private function fetchProviderExtras(array $providerIds): array
    {
        if ($providerIds === []) {
            return [];
        }

        $rows = DB::connection('pgsql')
            ->table('provider_profiles')
            ->whereIn('id', array_slice($providerIds, 0, 100))
            ->where('is_published', true)
            ->get([
                'id',
                'slug',
                'display_name',
                'headline_ar',
                'headline_en',
                'bio_ar',
                'bio_en',
                'primary_specialization',
                'skills',
                'years_of_experience',
                'experience_summary',
                'city',
                'area',
                'delivery_preference',
                'verification_status',
                'is_available',
            ]);

        $map = [];
        foreach ($rows as $row) {
            $skills = $this->catalog->parsePgTextArray($row->skills ?? null);
            $filled = 0;
            $checks = [
                ! empty($row->display_name),
                ! empty($row->headline_ar) || ! empty($row->headline_en),
                ! empty($row->bio_ar) || ! empty($row->bio_en),
                ! empty($row->primary_specialization),
                count($skills) > 0,
                (int) ($row->years_of_experience ?? 0) > 0,
                ! empty($row->experience_summary),
                ! empty($row->city) || (string) ($row->delivery_preference ?? '') === 'remote',
            ];
            foreach ($checks as $ok) {
                if ($ok) {
                    $filled++;
                }
            }
            $completionPct = (int) round(($filled / count($checks)) * 100);

            $map[(string) $row->id] = [
                'skills' => $skills,
                'headlineAr' => $row->headline_ar !== null ? (string) $row->headline_ar : null,
                'headlineEn' => $row->headline_en !== null ? (string) $row->headline_en : null,
                'bioAr' => $row->bio_ar !== null ? (string) $row->bio_ar : null,
                'bioEn' => $row->bio_en !== null ? (string) $row->bio_en : null,
                'primarySpecialization' => $row->primary_specialization !== null ? (string) $row->primary_specialization : null,
                'yearsOfExperience' => max(0, (int) ($row->years_of_experience ?? 0)),
                'city' => $row->city !== null ? (string) $row->city : null,
                'area' => $row->area !== null ? (string) $row->area : null,
                'isVerified' => (string) ($row->verification_status ?? '') === 'verified',
                'isAvailable' => (bool) ($row->is_available ?? true),
                'completionPercent' => $completionPct,
            ];
        }

        return $map;
    }

    /**
     * @param  array<string, mixed>  $svc
     * @param  array<string, mixed>  $criteria
     * @param  array<string, float>  $weights
     * @param  array<string, array<string, mixed>>  $providerExtras
     * @param  array{services: array<string, array<string, int>>, providers: array<string, array<string, int>>}  $signals
     * @return array<string, mixed>
     */
    private function scoreCandidate(
        array $svc,
        array $criteria,
        array $weights,
        array $providerExtras,
        array $signals,
    ): array {
        $serviceId = (string) $svc['id'];
        $providerArr = is_array($svc['provider'] ?? null) ? $svc['provider'] : [];
        $providerId = (string) ($svc['providerId'] ?? $providerArr['id'] ?? '');
        $extra = $providerExtras[$providerId] ?? [];

        $svcSig = $signals['services'][$serviceId] ?? ['total' => 0, 'completed' => 0, 'recent30d' => 0];
        $provSig = $signals['providers'][$providerId] ?? ['total' => 0, 'completed' => 0, 'recent30d' => 0, 'qualificationsCount' => 0, 'portfolioCount' => 0];

        $deliveryType = (string) ($svc['deliveryType'] ?? 'both');
        $serviceCity = isset($svc['city']) && is_string($svc['city']) ? $svc['city'] : ($extra['city'] ?? null);
        $serviceArea = isset($svc['area']) && is_string($svc['area']) ? $svc['area'] : ($extra['area'] ?? null);
        $priceAmount = isset($svc['priceAmount']) && is_numeric($svc['priceAmount']) ? (float) $svc['priceAmount'] : null;
        $currencyCode = (string) ($svc['currencyCode'] ?? 'YER');
        $pricingModel = (string) ($svc['pricingModel'] ?? 'fixed');
        $avgRating = isset($svc['averageRating']) && is_numeric($svc['averageRating'])
            ? (float) $svc['averageRating']
            : (isset($providerArr['averageRating']) && is_numeric($providerArr['averageRating']) ? (float) $providerArr['averageRating'] : null);
        $reviewCount = max(0, (int) ($svc['reviewCount'] ?? $providerArr['reviewCount'] ?? 0));
        $isVerified = (bool) ($extra['isVerified'] ?? ($providerArr['verificationStatus'] ?? '') === 'verified' ?? false);
        $isAvailable = (bool) ($extra['isAvailable'] ?? $providerArr['isAvailable'] ?? true);
        $skills = is_array($extra['skills'] ?? null) ? $extra['skills'] : [];
        $specialization = $extra['primarySpecialization'] ?? ($providerArr['primarySpecialization'] ?? null);

        // 1. Service relevance & 2. Specialization/skills match
        $tokens = SearchNormalizer::tokenize($this->composeEffectiveQuery((string) $criteria['queryText'], (array) $criteria['keywords']))['coreTokens'];
        $serviceHaystack = SearchNormalizer::normalize(implode(' ', array_filter([
            (string) ($svc['titleAr'] ?? ''),
            (string) ($svc['titleEn'] ?? ''),
            (string) ($svc['descriptionAr'] ?? ''),
            (string) ($svc['descriptionEn'] ?? ''),
            (string) ($svc['categoryNameAr'] ?? ''),
            (string) ($svc['categoryNameEn'] ?? ''),
            (string) ($svc['subcategoryNameAr'] ?? ''),
            (string) ($svc['subcategoryNameEn'] ?? ''),
        ])));
        $skillHaystack = SearchNormalizer::normalize(implode(' ', array_filter([
            (string) ($specialization ?? ''),
            implode(' ', $skills),
            (string) ($extra['headlineAr'] ?? ''),
            (string) ($extra['headlineEn'] ?? ''),
        ])));

        $serviceRelevance = $tokens === [] ? 0.8 : $this->tokenOverlapScore($tokens, $serviceHaystack);
        $specializationSkills = $tokens === [] ? 0.75 : $this->tokenOverlapScore($tokens, $skillHaystack);

        // 3. Location fit + difference tracking
        $differences = [];
        $reasons = [];
        $locationFit = 1.0;
        if (($criteria['deliveryType'] ?? null) !== 'remote' && ! empty($criteria['city'])) {
            $wantedCityAliases = SearchNormalizer::resolveLocationAliases((string) $criteria['city'], 'city', DB::connection('pgsql'));
            $normalizedServiceCity = SearchNormalizer::normalize((string) ($serviceCity ?? ''));
            $cityMatched = $deliveryType === 'remote'
                || ($normalizedServiceCity !== '' && in_array($normalizedServiceCity, $wantedCityAliases, true));
            if ($cityMatched) {
                $locationFit = 1.0;
                $reasons[] = 'location_match';
            } else {
                $locationFit = 0.25;
                $differences[] = 'different_city';
            }
        }

        // 4. Delivery fit + difference tracking
        $deliveryFit = 1.0;
        if (! empty($criteria['deliveryType'])) {
            $wantedDelivery = (string) $criteria['deliveryType'];
            if ($deliveryType === $wantedDelivery || $deliveryType === 'both' || $wantedDelivery === 'both') {
                $deliveryFit = 1.0;
                $reasons[] = 'delivery_match';
            } else {
                $deliveryFit = 0.2;
                $differences[] = 'different_delivery_mode';
            }
        }

        // 5. Bayesian smoothed rating (0 reviews -> neutral 0.50, never penalized!)
        $ratingBayesian = $this->computeBayesianRating($avgRating, $reviewCount);
        if ($avgRating !== null && $avgRating >= 4.2 && $reviewCount >= 2) {
            $reasons[] = 'strong_rating';
        }

        // 6. Verification status (strictly separate from ratings!)
        $verificationStatus = $isVerified ? 1.0 : 0.35;
        if ($isVerified) {
            $reasons[] = 'verified_provider';
        }

        // 7. Profile completeness (including real qualification & portfolio counts)
        $baseCompletion = (int) ($extra['completionPercent'] ?? 70);
        $bonus = min(15, ($provSig['qualificationsCount'] > 0 ? 8 : 0) + ($provSig['portfolioCount'] > 0 ? 7 : 0));
        $profileCompletionPercent = min(100, $baseCompletion + $bonus);
        $profileCompleteness = round($profileCompletionPercent / 100.0, 4);
        if ($profileCompletionPercent >= 80) {
            $reasons[] = 'complete_profile';
        }

        // 8. Real demand (strictly from DB counts via `get_recommendation_signals`)
        $effectiveTotalReq = max($svcSig['total'], $provSig['total']);
        $effectiveCompletedReq = max($svcSig['completed'], $provSig['completed']);
        $effectiveRecentReq = max($svcSig['recent30d'], $provSig['recent30d']);
        $hasHighDemandBadge = $effectiveTotalReq >= self::HIGH_DEMAND_THRESHOLDS['minTotalRequests']
            && ($effectiveCompletedReq >= self::HIGH_DEMAND_THRESHOLDS['minCompletedRequests']
                || $effectiveRecentReq >= self::HIGH_DEMAND_THRESHOLDS['minRecentRequests30d']);
        $realDemand = min(1.0, ($effectiveTotalReq * 0.12) + ($effectiveCompletedReq * 0.18));
        if ($hasHighDemandBadge) {
            $reasons[] = 'high_demand';
        }

        // 9. Budget fit
        $budgetFit = 1.0;
        if ($criteria['maxBudget'] !== null && (float) $criteria['maxBudget'] > 0) {
            $wantedMax = (float) $criteria['maxBudget'];
            $wantedCur = $criteria['currencyCode'] ?? null;
            if ($priceAmount === null || $pricingModel === 'custom_quote') {
                $budgetFit = 0.65;
            } elseif ($wantedCur !== null && strtoupper($currencyCode) !== strtoupper((string) $wantedCur)) {
                $budgetFit = 0.6;
            } elseif ($priceAmount <= $wantedMax) {
                $budgetFit = 1.0;
                $reasons[] = 'within_budget';
            } else {
                $budgetFit = max(0.1, 1.0 - (($priceAmount - $wantedMax) / max(1.0, $wantedMax)));
                $differences[] = 'above_budget';
            }
        }

        // 10. Availability
        $availability = $isAvailable ? 1.0 : 0.25;
        if ($isAvailable) {
            $reasons[] = 'available_now';
        }

        if ($serviceRelevance >= 0.45) {
            array_unshift($reasons, 'service_match');
        }
        if ($specializationSkills >= 0.45) {
            $reasons[] = 'specialty_match';
        }

        // Check broader category difference
        if (! empty($criteria['subcategorySlug']) && ($svc['subcategorySlug'] ?? null) !== $criteria['subcategorySlug']) {
            $differences[] = 'broader_category';
        }

        $breakdown = [
            'serviceRelevance' => round($serviceRelevance, 4),
            'specializationSkills' => round($specializationSkills, 4),
            'locationFit' => round($locationFit, 4),
            'deliveryFit' => round($deliveryFit, 4),
            'ratingBayesian' => round($ratingBayesian, 4),
            'verificationStatus' => round($verificationStatus, 4),
            'profileCompleteness' => round($profileCompleteness, 4),
            'realDemand' => round($realDemand, 4),
            'budgetFit' => round($budgetFit, 4),
            'availability' => round($availability, 4),
        ];

        $totalScore = 0.0;
        foreach ($breakdown as $k => $val) {
            $totalScore += $val * ($weights[$k] ?? 0.0);
        }
        $totalScore = round($totalScore * 100.0, 2);

        $matchTier = $differences === [] ? 'exact' : 'near';

        return [
            'serviceId' => $serviceId,
            'serviceSlug' => (string) ($svc['slug'] ?? $serviceId),
            'titleAr' => (string) ($svc['titleAr'] ?? ''),
            'titleEn' => isset($svc['titleEn']) ? (string) $svc['titleEn'] : null,
            'descriptionAr' => (string) ($svc['descriptionAr'] ?? ''),
            'descriptionEn' => isset($svc['descriptionEn']) ? (string) $svc['descriptionEn'] : null,
            'categoryNameAr' => isset($svc['categoryNameAr']) ? (string) $svc['categoryNameAr'] : null,
            'categoryNameEn' => isset($svc['categoryNameEn']) ? (string) $svc['categoryNameEn'] : null,
            'subcategoryNameAr' => isset($svc['subcategoryNameAr']) ? (string) $svc['subcategoryNameAr'] : null,
            'subcategoryNameEn' => isset($svc['subcategoryNameEn']) ? (string) $svc['subcategoryNameEn'] : null,
            'pricingModel' => $pricingModel,
            'priceAmount' => $priceAmount,
            'currencyCode' => $currencyCode,
            'pricingUnit' => isset($svc['pricingUnit']) ? (string) $svc['pricingUnit'] : null,
            'deliveryType' => $deliveryType,
            'city' => $serviceCity,
            'area' => $serviceArea,
            'coverImageUrl' => isset($svc['coverImageUrl']) ? (string) $svc['coverImageUrl'] : null,
            'provider' => [
                'id' => $providerId,
                'slug' => (string) ($providerArr['slug'] ?? ''),
                'displayName' => (string) ($providerArr['displayName'] ?? ''),
                'avatarUrl' => isset($providerArr['avatarUrl']) ? (string) $providerArr['avatarUrl'] : null,
                'headlineAr' => $extra['headlineAr'] ?? null,
                'headlineEn' => $extra['headlineEn'] ?? null,
                'primarySpecialization' => $specialization !== null ? (string) $specialization : null,
                'city' => $extra['city'] ?? ($providerArr['city'] ?? null),
                'area' => $extra['area'] ?? ($providerArr['area'] ?? null),
                'yearsOfExperience' => (int) ($extra['yearsOfExperience'] ?? $providerArr['yearsOfExperience'] ?? 0),
                'isVerified' => $isVerified,
                'isAvailable' => $isAvailable,
            ],
            'averageRating' => $avgRating !== null ? round($avgRating, 2) : null,
            'reviewCount' => $reviewCount,
            'hasHighDemandBadge' => $hasHighDemandBadge,
            'realRequestCount' => $effectiveTotalReq,
            'profileCompletionPercent' => $profileCompletionPercent,
            'isSponsored' => false,
            'matchTier' => $matchTier,
            'totalScore' => $totalScore,
            'breakdown' => $breakdown,
            'matchReasons' => array_values(array_unique($reasons)),
            'differences' => array_values(array_unique($differences)),
        ];
    }

    /**
     * Optional OpenRouter LLM re-ranking of top bounded real candidates.
     * Strictly verifies every returned serviceId exists in `$items` (never invents items).
     *
     * @param  array<int, array<string, mixed>>  $items
     * @param  array<string, mixed>  $criteria
     * @return array{0: array<int, array<string, mixed>>, 1: bool}
     */
    private function tryOptionalLlmRerank(
        array $items,
        array $criteria,
        string $locale,
        ?string $actorId,
        string $actorScope,
    ): array {
        $window = array_slice($items, 0, 8);
        $compact = array_map(static fn (array $item): array => [
            'serviceId' => $item['serviceId'],
            'title' => $locale === 'ar' ? $item['titleAr'] : ($item['titleEn'] ?: $item['titleAr']),
            'provider' => $item['provider']['displayName'],
            'specialty' => $item['provider']['primarySpecialization'],
            'city' => $item['city'],
            'deliveryType' => $item['deliveryType'],
            'price' => $item['priceAmount'],
            'currency' => $item['currencyCode'],
            'verified' => $item['provider']['isVerified'],
            'rating' => $item['averageRating'],
            'reviews' => $item['reviewCount'],
            'matchTier' => $item['matchTier'],
            'baseScore' => $item['totalScore'],
        ], $window);

        $messages = [
            [
                'role' => 'system',
                'content' => implode("\n\n", [
                    'You are the Dalilak Marketplace Recommendation Re-Ranker.',
                    AiSecurity::CORE_SECURITY_PREAMBLE,
                    AiSecurity::JSON_OUTPUT_RULE,
                    'Re-order ONLY the provided real candidate `serviceId` values from best fit to least fit for the customer criteria. Never invent new IDs. Return JSON: { "orderedServiceIds": ["uuid", ...] }.',
                ]),
            ],
            [
                'role' => 'user',
                'content' => AiSecurity::wrapUntrustedUserContent(
                    'recommendation_query',
                    json_encode(['criteria' => $criteria, 'candidates' => $compact], JSON_UNESCAPED_UNICODE) ?: '{}',
                ),
            ],
        ];

        try {
            $res = $this->transport->chat([
                'feature' => 'recommendation_rerank',
                'messages' => $messages,
                'temperature' => 0.1,
                'maxTokens' => 240,
                'jsonMode' => true,
                'locale' => $locale,
            ]);

            $jsonStr = AiSecurity::extractJsonFromAiOutput($res['content']);
            $decoded = json_decode($jsonStr, true);
            $orderedIds = is_array($decoded['orderedServiceIds'] ?? null) ? $decoded['orderedServiceIds'] : [];

            $byId = [];
            foreach ($items as $item) {
                $byId[(string) $item['serviceId']] = $item;
            }

            $validOrdered = [];
            foreach ($orderedIds as $candidateId) {
                if (is_string($candidateId) && isset($byId[$candidateId]) && ! isset($validOrdered[$candidateId])) {
                    $validOrdered[$candidateId] = $byId[$candidateId];
                }
            }

            if ($validOrdered === []) {
                $this->usage->recordUsageLog([
                    'userId' => $actorId,
                    'actorScope' => $actorScope,
                    'feature' => 'recommendation_rerank',
                    'status' => 'invalid_output',
                    'locale' => $locale,
                    'usage' => $res['usage'],
                    'metadata' => ['reason' => 'no_valid_candidate_ids'],
                ]);

                return [$items, false];
            }

            foreach ($items as $item) {
                $id = (string) $item['serviceId'];
                if (! isset($validOrdered[$id])) {
                    $validOrdered[$id] = $item;
                }
            }

            $this->usage->recordUsageLog([
                'userId' => $actorId,
                'actorScope' => $actorScope,
                'feature' => 'recommendation_rerank',
                'status' => 'success',
                'locale' => $locale,
                'usage' => $res['usage'],
                'metadata' => ['rerankedCount' => count($validOrdered)],
            ]);

            return [array_values($validOrdered), true];
        } catch (Throwable $e) {
            $this->usage->recordUsageLog([
                'userId' => $actorId,
                'actorScope' => $actorScope,
                'feature' => 'recommendation_rerank',
                'status' => $e instanceof AiServiceException && $e->errorCode === 'AI_TIMEOUT' ? 'timeout' : 'error',
                'locale' => $locale,
                'metadata' => ['errorCode' => $e instanceof AiServiceException ? $e->errorCode : 'UNKNOWN'],
            ]);

            return [$items, false];
        }
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return array<string, float>
     */
    public function resolveEffectiveWeights(array $criteria): array
    {
        $merged = self::DEFAULT_WEIGHTS;
        if (($criteria['deliveryType'] ?? null) === 'remote' || empty($criteria['city'])) {
            $merged['locationFit'] = 0.0;
        }
        if ($criteria['maxBudget'] === null || (float) $criteria['maxBudget'] <= 0) {
            $merged['budgetFit'] = 0.0;
        }
        if (empty($criteria['deliveryType'])) {
            $merged['deliveryFit'] = 0.0;
        }

        $total = array_sum($merged);
        if ($total <= 0) {
            return self::DEFAULT_WEIGHTS;
        }

        $normalized = [];
        foreach ($merged as $k => $v) {
            $normalized[$k] = round($v / $total, 6);
        }

        return $normalized;
    }

    public function computeBayesianRating(?float $averageRating, int $reviewCount): float
    {
        if ($averageRating === null || $reviewCount <= 0) {
            return 0.5;
        }
        $clamped = min(5.0, max(1.0, $averageRating));
        $bayesian = ((self::BAYESIAN_PRIOR_WEIGHT * self::BAYESIAN_PRIOR_MEAN) + ($reviewCount * $clamped))
            / (self::BAYESIAN_PRIOR_WEIGHT + $reviewCount);

        return min(1.0, max(0.0, ($bayesian - 1.0) / 4.0));
    }

    /** @param  array<string, mixed>  $criteria */
    public function buildCriteriaFingerprint(array $criteria): string
    {
        $keywords = array_values(array_filter(array_map(
            static fn ($k): string => mb_strtolower(trim((string) $k), 'UTF-8'),
            (array) ($criteria['keywords'] ?? []),
        )));
        sort($keywords);

        $canonical = [
            'queryText' => mb_strtolower(trim((string) ($criteria['queryText'] ?? '')), 'UTF-8'),
            'categorySlug' => $criteria['categorySlug'] ?? null,
            'subcategorySlug' => $criteria['subcategorySlug'] ?? null,
            'keywords' => $keywords,
            'deliveryType' => $criteria['deliveryType'] ?? null,
            'city' => $criteria['city'] !== null ? mb_strtolower(trim((string) $criteria['city']), 'UTF-8') : null,
            'area' => $criteria['area'] !== null ? mb_strtolower(trim((string) $criteria['area']), 'UTF-8') : null,
            'maxBudget' => $criteria['maxBudget'] ?? null,
            'currencyCode' => $criteria['currencyCode'] ?? null,
        ];

        return substr(hash('sha256', json_encode($canonical, JSON_UNESCAPED_UNICODE) ?: '{}'), 0, 24);
    }

    /** @param  array<int, string>  $tokens */
    private function tokenOverlapScore(array $tokens, string $normalizedHaystack): float
    {
        if ($tokens === [] || $normalizedHaystack === '') {
            return 0.0;
        }
        $hits = 0;
        foreach ($tokens as $tok) {
            if ($tok !== '' && mb_strpos($normalizedHaystack, $tok) !== false) {
                $hits++;
            }
        }

        return min(1.0, $hits / max(1, count($tokens)));
    }

    /** @param  array<int, string>  $keywords */
    private function composeEffectiveQuery(string $queryText, array $keywords): string
    {
        $parts = [];
        if (trim($queryText) !== '') {
            $parts[] = trim($queryText);
        }
        foreach ($keywords as $kw) {
            if ($kw !== '' && ($parts === [] || mb_stripos($parts[0], $kw) === false)) {
                $parts[] = $kw;
            }
        }

        return mb_substr(trim(implode(' ', $parts)), 0, 120, 'UTF-8');
    }

    private function cleanNullableString(mixed $val, int $maxLen): ?string
    {
        if (! is_string($val)) {
            return null;
        }
        $cleaned = AiSecurity::sanitizeUserInput($val, $maxLen);

        return $cleaned !== '' ? $cleaned : null;
    }

    /** @param  array<int, string>  $uuids */
    private function toPgUuidArray(array $uuids): string
    {
        $valid = array_values(array_filter(
            $uuids,
            static fn (string $u): bool => preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $u) === 1,
        ));

        return '{'.implode(',', $valid).'}';
    }
}
