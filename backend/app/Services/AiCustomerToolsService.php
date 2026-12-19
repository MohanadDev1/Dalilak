<?php

namespace App\Services;

use App\Support\Ai\AiSecurity;
use App\Support\Ai\AiServiceException;
use Illuminate\Database\QueryException;
use PDOException;
use Throwable;

/**
 * Authoritative Read-Only Backend Tool Registry for Dalilak AI Customer Assistant (`F-067`).
 *
 * Preserves ALL 7 read-only tools verbatim:
 * 1. `search_services`
 * 2. `search_providers` (distinct provider search path via R03 `MarketplaceSearchService`)
 * 3. `get_service_details`
 * 4. `get_provider_profile`
 * 5. `compare_providers`
 * 6. `get_categories`
 * 7. `get_platform_help`
 *
 * Security & Isolation Guarantees:
 * - Strictly read-only (`mutatesData: false`), zero SQL generation by the model.
 * - Per-turn budget (`MAX_TOTAL_TOOL_CALLS_PER_TURN = 4` + per-tool caps).
 * - Strict input validation + prompt/SQL injection rejection.
 * - Reuses R03 public catalog visibility rules (excludes suspended/unpublished/private contact).
 * - Database errors NEVER return empty results — always propagate `TOOL_DATABASE_ERROR`.
 */
final class AiCustomerToolsService
{
    public const MAX_TOTAL_TOOL_CALLS_PER_TURN = 4;

    public const TOOL_NAMES = [
        'search_services',
        'search_providers',
        'get_service_details',
        'get_provider_profile',
        'compare_providers',
        'get_categories',
        'get_platform_help',
    ];

    public const PER_TOOL_CAPS = [
        'search_services' => 2,
        'search_providers' => 2,
        'get_service_details' => 2,
        'get_provider_profile' => 2,
        'compare_providers' => 1,
        'get_categories' => 1,
        'get_platform_help' => 2,
    ];

    public const PLATFORM_HELP_TOPICS = [
        'how_to_request_service',
        'become_provider',
        'verification',
        'reviews_ratings',
        'account_login',
        'pricing_payment',
        'privacy_ai',
        'general',
    ];

    public function __construct(
        private readonly AiRecommendationService $recommendations,
        private readonly MarketplaceSearchService $search,
        private readonly PublicCatalogService $catalog,
    ) {}

    /**
     * OpenAI-compatible function tool definitions exposed to models supporting native tool calling.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function toolDefinitions(): array
    {
        return [
            [
                'type' => 'function',
                'function' => [
                    'name' => 'search_services',
                    'description' => 'Search published Dalilak services by need, category, specialty, delivery, city, or budget.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'query' => ['type' => 'string', 'maxLength' => 200, 'description' => 'Requested service or specialist.'],
                            'categorySlug' => ['type' => 'string', 'description' => 'Active category slug if clear.'],
                            'subcategorySlug' => ['type' => 'string', 'description' => 'Active subcategory slug if clear.'],
                            'subjectOrSpecialty' => ['type' => 'string', 'description' => 'Specific subject or stack if stated.'],
                            'keywords' => ['type' => 'array', 'items' => ['type' => 'string'], 'maxItems' => 8],
                            'deliveryType' => ['type' => 'string', 'enum' => ['in_person', 'remote', 'both']],
                            'city' => ['type' => 'string', 'description' => 'Yemeni city (omit for remote).'],
                            'maxBudget' => ['type' => 'number', 'minimum' => 0],
                            'currencyCode' => ['type' => 'string', 'enum' => ['YER', 'USD', 'SAR']],
                            'locale' => ['type' => 'string', 'enum' => ['ar', 'en']],
                            'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 12],
                        ],
                        'required' => ['query', 'locale'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'search_providers',
                    'description' => 'Search published Dalilak providers by query, specialty, or city.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'query' => ['type' => 'string', 'maxLength' => 160],
                            'city' => ['type' => 'string', 'maxLength' => 80],
                            'verifiedOnly' => ['type' => 'boolean'],
                            'limit' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 12],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'get_service_details',
                    'description' => 'Get public details of a published service by UUID or slug.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'serviceIdOrSlug' => ['type' => 'string', 'minLength' => 2, 'maxLength' => 140],
                        ],
                        'required' => ['serviceIdOrSlug'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'get_provider_profile',
                    'description' => 'Get public profile, skills, verification, ratings, and services of a provider by slug.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'slug' => ['type' => 'string', 'minLength' => 2, 'maxLength' => 140],
                        ],
                        'required' => ['slug'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'compare_providers',
                    'description' => 'Compare published services/providers by price, rating, verification, or overall fit.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'query' => ['type' => 'string', 'maxLength' => 200],
                            'categorySlug' => ['type' => 'string'],
                            'subcategorySlug' => ['type' => 'string'],
                            'subjectOrSpecialty' => ['type' => 'string'],
                            'keywords' => ['type' => 'array', 'items' => ['type' => 'string'], 'maxItems' => 8],
                            'deliveryType' => ['type' => 'string', 'enum' => ['in_person', 'remote', 'both']],
                            'city' => ['type' => 'string'],
                            'maxBudget' => ['type' => 'number', 'minimum' => 0],
                            'currencyCode' => ['type' => 'string', 'enum' => ['YER', 'USD', 'SAR']],
                            'focus' => ['type' => 'string', 'enum' => ['price', 'rating', 'verified', 'overall']],
                            'locale' => ['type' => 'string', 'enum' => ['ar', 'en']],
                            'limit' => ['type' => 'integer', 'minimum' => 2, 'maximum' => 6],
                        ],
                        'required' => ['query', 'locale'],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'get_categories',
                    'description' => 'List active Dalilak categories and subcategories.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'locale' => ['type' => 'string', 'enum' => ['ar', 'en']],
                        ],
                    ],
                ],
            ],
            [
                'type' => 'function',
                'function' => [
                    'name' => 'get_platform_help',
                    'description' => 'Get official Dalilak platform help by topic.',
                    'parameters' => [
                        'type' => 'object',
                        'properties' => [
                            'topic' => ['type' => 'string', 'enum' => self::PLATFORM_HELP_TOPICS],
                            'locale' => ['type' => 'string', 'enum' => ['ar', 'en']],
                        ],
                        'required' => ['topic', 'locale'],
                    ],
                ],
            ],
        ];
    }

    /**
     * @return array{totalCalls: int, callsByTool: array<string, int>, executedTools: array<int, string>}
     */
    public static function createTurnBudget(): array
    {
        return [
            'totalCalls' => 0,
            'callsByTool' => [],
            'executedTools' => [],
        ];
    }

    /**
     * Executes a single validated, read-only customer tool within the turn budget.
     *
     * @param  array<string, mixed>  $rawInput
     * @param  array{totalCalls: int, callsByTool: array<string, int>, executedTools: array<int, string>}  $budget
     * @return array{ok: bool, toolName: string, latencyMs: int, data: mixed, error: array{code: string, message: string}|null}
     */
    public function execute(
        string $toolName,
        array $rawInput,
        string $actorScope,
        array &$budget,
    ): array {
        $startedAtMs = (int) round(microtime(true) * 1000);

        if (! in_array($toolName, self::TOOL_NAMES, true)) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_INVALID_INPUT', "Unknown tool '{$toolName}'.");
        }

        if (! in_array($actorScope, ['guest', 'customer', 'provider', 'admin'], true)) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_UNAUTHORIZED', 'Unauthorized actor scope.');
        }

        if ($budget['totalCalls'] >= self::MAX_TOTAL_TOOL_CALLS_PER_TURN) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_RATE_LIMITED', 'Maximum tool calls per turn reached.');
        }

        $toolCount = (int) ($budget['callsByTool'][$toolName] ?? 0);
        $toolCap = self::PER_TOOL_CAPS[$toolName] ?? 1;
        if ($toolCount >= $toolCap) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_RATE_LIMITED', "Per-turn limit reached for tool '{$toolName}'.");
        }

        // Screen all string inputs for prompt/SQL injection
        if ($this->containsInjection($rawInput)) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_INJECTION_BLOCKED', 'Unsafe tool input rejected.');
        }

        $budget['totalCalls']++;
        $budget['callsByTool'][$toolName] = $toolCount + 1;
        $budget['executedTools'][] = $toolName;

        try {
            $data = match ($toolName) {
                'search_services' => $this->runSearchServices($rawInput),
                'search_providers' => $this->runSearchProviders($rawInput),
                'get_service_details' => $this->runGetServiceDetails($rawInput),
                'get_provider_profile' => $this->runGetProviderProfile($rawInput),
                'compare_providers' => $this->runCompareProviders($rawInput),
                'get_categories' => $this->runGetCategories($rawInput),
                'get_platform_help' => $this->runGetPlatformHelp($rawInput),
            };

            if ($data === null && in_array($toolName, ['get_service_details', 'get_provider_profile'], true)) {
                return $this->fail($toolName, $startedAtMs, 'TOOL_NOT_FOUND', 'Requested published record was not found.');
            }

            return [
                'ok' => true,
                'toolName' => $toolName,
                'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
                'data' => $data,
                'error' => null,
            ];
        } catch (AiServiceException $e) {
            $code = match ($e->errorCode) {
                'AI_DATABASE_ERROR' => 'TOOL_DATABASE_ERROR',
                'AI_PROMPT_INJECTION_BLOCKED' => 'TOOL_INJECTION_BLOCKED',
                'AI_INVALID_INPUT' => 'TOOL_INVALID_INPUT',
                default => 'TOOL_EXECUTION_FAILED',
            };

            return $this->fail($toolName, $startedAtMs, $code, $e->getMessage());
        } catch (QueryException|PDOException $e) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_DATABASE_ERROR', 'Database query error in tool execution.');
        } catch (Throwable $e) {
            return $this->fail($toolName, $startedAtMs, 'TOOL_EXECUTION_FAILED', 'Tool execution failed unexpectedly.');
        }
    }

    /**
     * Tool 1: `search_services`
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function runSearchServices(array $rawInput): array
    {
        $locale = ($rawInput['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $limit = max(1, min(12, (int) ($rawInput['limit'] ?? 8)));
        $criteria = $this->extractServiceCriteria($rawInput, $limit);

        $rec = $this->recommendations->recommend($criteria, $locale, false);

        return [
            'searchId' => $rec['searchId'],
            'criteriaFingerprint' => $rec['criteriaFingerprint'],
            'criteriaUsed' => $criteria,
            'recommendations' => $rec,
        ];
    }

    /**
     * Tool 2: `search_providers` (distinct provider search path reusing R03 `MarketplaceSearchService`)
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function runSearchProviders(array $rawInput): array
    {
        $query = AiSecurity::sanitizeUserInput((string) ($rawInput['query'] ?? ''), 160);
        $city = isset($rawInput['city']) && is_string($rawInput['city']) ? AiSecurity::sanitizeUserInput($rawInput['city'], 80) : null;
        $verifiedOnly = ($rawInput['verifiedOnly'] ?? false) === true;
        $limit = max(1, min(12, (int) ($rawInput['limit'] ?? 6)));

        $searchRes = $this->search->search([
            'query' => $query,
            'scope' => 'providers',
            'city' => $city !== '' ? $city : null,
            'sort' => 'relevance',
            'page' => 1,
            'pageSize' => max($limit, 12),
            'allowEmptyCriteria' => $query === '' && ($city === null || $city === ''),
        ], null);

        $providers = [];
        foreach ((array) ($searchRes['providers'] ?? []) as $p) {
            if (! is_array($p)) {
                continue;
            }
            $isVerified = ($p['isVerified'] ?? false) === true
                || (string) ($p['verificationStatus'] ?? '') === 'verified';
            if ($verifiedOnly && ! $isVerified) {
                continue;
            }
            $providers[] = [
                'id' => (string) ($p['id'] ?? ''),
                'slug' => (string) ($p['slug'] ?? ''),
                'displayName' => (string) ($p['displayName'] ?? ''),
                'headlineAr' => $p['headlineAr'] ?? null,
                'headlineEn' => $p['headlineEn'] ?? null,
                'primarySpecialization' => $p['primarySpecialization'] ?? null,
                'city' => $p['city'] ?? null,
                'area' => $p['area'] ?? null,
                'deliveryPreference' => (string) ($p['deliveryPreference'] ?? 'both'),
                'yearsOfExperience' => max(0, (int) ($p['yearsOfExperience'] ?? 0)),
                'skills' => array_values(array_slice((array) ($p['skills'] ?? []), 0, 10)),
                'isVerified' => $isVerified,
                'isAvailable' => (bool) ($p['isAvailable'] ?? true),
                'averageRating' => isset($p['averageRating']) && is_numeric($p['averageRating']) ? round((float) $p['averageRating'], 2) : null,
                'reviewCount' => max(0, (int) ($p['reviewCount'] ?? 0)),
                'servicesCount' => max(0, (int) ($p['publishedServicesCount'] ?? $p['servicesCount'] ?? 0)),
            ];
            if (count($providers) >= $limit) {
                break;
            }
        }

        return [
            'totalCount' => $verifiedOnly ? count($providers) : (int) ($searchRes['totalProvidersCount'] ?? count($providers)),
            'providers' => $providers,
        ];
    }

    /**
     * Tool 3: `get_service_details` (strictly public published services only, zero private fields)
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>|null
     */
    private function runGetServiceDetails(array $rawInput): ?array
    {
        $idOrSlug = trim((string) ($rawInput['serviceIdOrSlug'] ?? ''));
        if (preg_match('/^[a-zA-Z0-9_-]{2,140}$/', $idOrSlug) !== 1) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Invalid service identifier.');
        }

        $detail = $this->catalog->getServiceDetail($idOrSlug, null, false);
        if ($detail === null) {
            return null;
        }

        $svc = is_array($detail['service'] ?? null) ? $detail['service'] : $detail;
        $prov = is_array($detail['provider'] ?? null) ? $detail['provider'] : (is_array($svc['provider'] ?? null) ? $svc['provider'] : []);

        return [
            'serviceId' => (string) ($svc['id'] ?? ''),
            'slug' => (string) ($svc['slug'] ?? ''),
            'titleAr' => (string) ($svc['titleAr'] ?? ''),
            'titleEn' => $svc['titleEn'] ?? null,
            'descriptionAr' => (string) ($svc['descriptionAr'] ?? ''),
            'descriptionEn' => $svc['descriptionEn'] ?? null,
            'categoryNameAr' => $svc['categoryNameAr'] ?? null,
            'categoryNameEn' => $svc['categoryNameEn'] ?? null,
            'subcategoryNameAr' => $svc['subcategoryNameAr'] ?? null,
            'subcategoryNameEn' => $svc['subcategoryNameEn'] ?? null,
            'pricingModel' => (string) ($svc['pricingModel'] ?? 'fixed'),
            'priceAmount' => isset($svc['priceAmount']) && is_numeric($svc['priceAmount']) ? (float) $svc['priceAmount'] : null,
            'currencyCode' => (string) ($svc['currencyCode'] ?? 'YER'),
            'pricingUnit' => $svc['pricingUnit'] ?? null,
            'deliveryType' => (string) ($svc['deliveryType'] ?? 'both'),
            'city' => $svc['city'] ?? null,
            'area' => $svc['area'] ?? null,
            'provider' => [
                'id' => (string) ($prov['id'] ?? ''),
                'slug' => (string) ($prov['slug'] ?? ''),
                'displayName' => (string) ($prov['displayName'] ?? ''),
                'primarySpecialization' => $prov['primarySpecialization'] ?? null,
                'isVerified' => (string) ($prov['verificationStatus'] ?? '') === 'verified',
                'isAvailable' => (bool) ($prov['isAvailable'] ?? true),
                'yearsOfExperience' => max(0, (int) ($prov['yearsOfExperience'] ?? 0)),
                'averageRating' => isset($prov['averageRating']) && is_numeric($prov['averageRating']) ? round((float) $prov['averageRating'], 2) : null,
                'reviewCount' => max(0, (int) ($prov['reviewCount'] ?? 0)),
            ],
        ];
    }

    /**
     * Tool 4: `get_provider_profile` (strictly public fields only — NEVER emits phone/email/KYC docs)
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>|null
     */
    private function runGetProviderProfile(array $rawInput): ?array
    {
        $slug = trim((string) ($rawInput['slug'] ?? ''));
        if (preg_match('/^[a-zA-Z0-9_-]{2,140}$/', $slug) !== 1) {
            throw new AiServiceException('AI_INVALID_INPUT', 'Invalid provider slug.');
        }

        $detail = $this->catalog->getProviderDetailBySlug($slug, null);
        if ($detail === null) {
            return null;
        }

        $prov = is_array($detail['provider'] ?? null) ? $detail['provider'] : [];
        $services = [];
        foreach (array_slice((array) ($detail['services'] ?? []), 0, 8) as $s) {
            if (! is_array($s)) {
                continue;
            }
            $services[] = [
                'serviceId' => (string) ($s['id'] ?? ''),
                'slug' => (string) ($s['slug'] ?? ''),
                'titleAr' => (string) ($s['titleAr'] ?? ''),
                'titleEn' => $s['titleEn'] ?? null,
                'pricingModel' => (string) ($s['pricingModel'] ?? 'fixed'),
                'priceAmount' => isset($s['priceAmount']) && is_numeric($s['priceAmount']) ? (float) $s['priceAmount'] : null,
                'currencyCode' => (string) ($s['currencyCode'] ?? 'YER'),
                'deliveryType' => (string) ($s['deliveryType'] ?? 'both'),
                'city' => $s['city'] ?? null,
            ];
        }

        return [
            'id' => (string) ($prov['id'] ?? ''),
            'slug' => (string) ($prov['slug'] ?? $slug),
            'displayName' => (string) ($prov['displayName'] ?? ''),
            'headlineAr' => $prov['headlineAr'] ?? null,
            'headlineEn' => $prov['headlineEn'] ?? null,
            'bioAr' => $prov['bioAr'] ?? null,
            'bioEn' => $prov['bioEn'] ?? null,
            'primarySpecialization' => $prov['primarySpecialization'] ?? null,
            'skills' => array_values(array_slice((array) ($prov['skills'] ?? []), 0, 15)),
            'yearsOfExperience' => max(0, (int) ($prov['yearsOfExperience'] ?? 0)),
            'city' => $prov['city'] ?? null,
            'area' => $prov['area'] ?? null,
            'deliveryPreference' => (string) ($prov['deliveryPreference'] ?? 'both'),
            'isVerified' => (string) ($prov['verificationStatus'] ?? '') === 'verified',
            'isAvailable' => (bool) ($prov['isAvailable'] ?? true),
            'averageRating' => isset($prov['averageRating']) && is_numeric($prov['averageRating']) ? round((float) $prov['averageRating'], 2) : null,
            'reviewCount' => max(0, (int) ($prov['reviewCount'] ?? 0)),
            'qualificationsCount' => count((array) ($detail['qualifications'] ?? [])),
            'portfolioCount' => count((array) ($detail['portfolio'] ?? [])),
            'services' => $services,
        ];
    }

    /**
     * Tool 5: `compare_providers`
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function runCompareProviders(array $rawInput): array
    {
        $locale = ($rawInput['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $focus = in_array($rawInput['focus'] ?? null, ['price', 'rating', 'verified', 'overall'], true)
            ? (string) $rawInput['focus']
            : 'overall';
        $limit = max(2, min(6, (int) ($rawInput['limit'] ?? 4)));
        $criteria = $this->extractServiceCriteria($rawInput, $limit);

        $rec = $this->recommendations->recommend($criteria, $locale, false);
        $items = (array) ($rec['items'] ?? []);

        if ($focus === 'price') {
            usort($items, static function (array $a, array $b): int {
                $pa = $a['priceAmount'] ?? PHP_FLOAT_MAX;
                $pb = $b['priceAmount'] ?? PHP_FLOAT_MAX;

                return $pa <=> $pb;
            });
        } elseif ($focus === 'rating') {
            usort($items, static fn (array $a, array $b): int => ($b['averageRating'] ?? 0.0) <=> ($a['averageRating'] ?? 0.0));
        } elseif ($focus === 'verified') {
            usort($items, static fn (array $a, array $b): int => ((int) $b['provider']['isVerified']) <=> ((int) $a['provider']['isVerified']));
        }

        $rows = array_map(static fn (array $item): array => [
            'serviceId' => $item['serviceId'],
            'serviceUrl' => "/{$locale}/services/{$item['serviceId']}",
            'providerUrl' => "/{$locale}/providers/{$item['provider']['slug']}",
            'title' => $locale === 'ar' ? $item['titleAr'] : ($item['titleEn'] ?: $item['titleAr']),
            'providerName' => $item['provider']['displayName'],
            'providerSlug' => $item['provider']['slug'],
            'priceAmount' => $item['priceAmount'],
            'currencyCode' => $item['currencyCode'],
            'pricingModel' => $item['pricingModel'],
            'deliveryType' => $item['deliveryType'],
            'city' => $item['city'],
            'averageRating' => $item['averageRating'],
            'reviewCount' => $item['reviewCount'],
            'isVerified' => $item['provider']['isVerified'],
            'yearsOfExperience' => $item['provider']['yearsOfExperience'],
            'matchTier' => $item['matchTier'],
            'differences' => $item['differences'],
        ], array_slice($items, 0, $limit));

        $rec['items'] = array_values(array_slice($items, 0, $limit));

        return [
            'focus' => $focus,
            'matchStatus' => $rec['matchStatus'],
            'comparisonRows' => $rows,
            'recommendations' => $rec,
        ];
    }

    /**
     * Tool 6: `get_categories`
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function runGetCategories(array $rawInput): array
    {
        $locale = ($rawInput['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $categories = $this->catalog->getActiveCategoriesWithSubcategories();

        return [
            'locale' => $locale,
            'totalCategories' => count($categories),
            'categories' => array_map(static fn (array $c): array => [
                'id' => $c['id'],
                'slug' => $c['slug'],
                'name' => $locale === 'ar' ? $c['nameAr'] : $c['nameEn'],
                'nameAr' => $c['nameAr'],
                'nameEn' => $c['nameEn'],
                'url' => "/{$locale}/categories/{$c['slug']}",
                'subcategories' => array_map(static fn (array $s): array => [
                    'id' => $s['id'],
                    'slug' => $s['slug'],
                    'name' => $locale === 'ar' ? $s['nameAr'] : $s['nameEn'],
                ], (array) ($c['subcategories'] ?? [])),
            ], $categories),
        ];
    }

    /**
     * Tool 7: `get_platform_help` (grounded static Dalilak help matching `resolveDalilakPlatformHelp`)
     *
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function runGetPlatformHelp(array $rawInput): array
    {
        $topic = in_array($rawInput['topic'] ?? null, self::PLATFORM_HELP_TOPICS, true)
            ? (string) $rawInput['topic']
            : 'general';
        $locale = ($rawInput['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $isAr = $locale === 'ar';
        $prefix = $isAr ? '/ar' : '/en';

        return match ($topic) {
            'how_to_request_service' => [
                'topic' => $topic,
                'title' => $isAr ? 'كيفية طلب خدمة في منصة دليلك' : 'How to request a service on Dalilak',
                'answer' => $isAr
                    ? "**خطوات طلب خدمة في منصة دليلك:**\n\n1. **ابحث عن الخدمة المناسبة** من صفحة [الخدمات](/ar/services) أو [البحث الذكي](/ar/search) أو عبر هذا المساعد.\n2. **افتح صفحة الخدمة أو ملف مقدم الخدمة** لمراجعة الوصف والسعر وطريقة التقديم والتقييمات الحقيقية وحالة التوثيق.\n3. **اضغط «طلب الخدمة»** (يتطلب تسجيل الدخول بحسابك)، ثم اكتب تفاصيل احتياجك بوضوح وأرسل الطلب.\n4. **تابع حالة الطلب** من لوحة العميل (`/ar/customer/requests`)."
                    : "**How to request a service on Dalilak:**\n\n1. **Find a matching service** via Services (`/en/services`), Search (`/en/search`), or this assistant.\n2. **Review the service & provider profile** (pricing, delivery mode, real reviews, and verification status).\n3. **Click Request Service** (sign in required), enter your project details, and submit.\n4. **Track request status** from your Customer Dashboard (`/en/customer/requests`).",
                'relatedRoutes' => ["{$prefix}/services", "{$prefix}/search", "{$prefix}/customer/requests"],
            ],
            'become_provider' => [
                'topic' => $topic,
                'title' => $isAr ? 'التسجيل والعمل كمقدم خدمة في دليلك' : 'Becoming a service provider on Dalilak',
                'answer' => $isAr
                    ? "**كيف تصبح مقدم خدمة في منصة دليلك:**\n\n1. **أنشئ حساباً أو سجّل الدخول** عبر صفحة [التسجيل](/ar/register).\n2. **انتقل إلى مساحة مقدم الخدمة** (`/ar/workspace`) وأكمل ملفك المهني.\n3. **أضف خدماتك** من (`/ar/provider/services/new`) واستفد من مساعد مقدم الخدمة الذكي.\n4. **أكمل التوثيق ونماذج الأعمال** لزيادة ثقة العملاء ونشر خدماتك."
                    : "**How to join Dalilak as a service provider:**\n\n1. **Create an account or sign in** at `/en/register`.\n2. **Open Provider Workspace** (`/en/workspace`) and complete your profile.\n3. **Publish your services** at `/en/provider/services/new`.\n4. **Complete verification & portfolio items** to strengthen trust and publish.",
                'relatedRoutes' => ["{$prefix}/register", "{$prefix}/workspace", "{$prefix}/provider/services/new"],
            ],
            'verification' => [
                'topic' => $topic,
                'title' => $isAr ? 'التوثيق والفرق بينه وبين التقييمات' : 'Provider verification vs. ratings',
                'answer' => $isAr
                    ? "**التوثيق في دليلك:**\n\n• **شارة «موثّق»:** تعني أن إدارة منصة دليلك راجعت بيانات ومؤهلات مقدم الخدمة واعتمدت توثيق حسابه.\n• **التقييمات:** تعكس آراء العملاء الفعليين بعد إكمال الطلبات، ودليلك يفصل دائماً بين التوثيق والتقييم."
                    : "**Verification on Dalilak:**\n\n• **Verified badge:** Dalilak administrators reviewed and verified the provider's credentials.\n• **Ratings & Reviews:** Genuine completed customer requests, strictly separated from verification.",
                'relatedRoutes' => ["{$prefix}/providers", "{$prefix}/workspace/profile"],
            ],
            'reviews_ratings' => [
                'topic' => $topic,
                'title' => $isAr ? 'التقييمات والمراجعات الموثّقة' : 'Verified reviews and ratings',
                'answer' => $isAr
                    ? 'يمكن للعميل إضافة تقييم واحد موثّق بعد إكمال طلبه فعلياً، وتُعرض أعداد التقييمات الحقيقية بوضوح دون تلاعب.'
                    : 'Customers can submit one verified review after an order is completed. Real review counts are always displayed transparently.',
                'relatedRoutes' => ["{$prefix}/customer/requests", "{$prefix}/providers"],
            ],
            'account_login' => [
                'topic' => $topic,
                'title' => $isAr ? 'الحساب الموحد وتسجيل الدخول' : 'Unified account & sign in',
                'answer' => $isAr
                    ? "يستخدم دليلك **حساباً موحداً** يتيح لك طلب الخدمات كعميل أو تفعيل ملف مقدم الخدمة من نفس الحساب. يمكنك الدخول عبر `{$prefix}/login` أو التسجيل عبر `{$prefix}/register`."
                    : "Dalilak uses a **unified account** allowing you to request services or activate a provider profile from the same account. Sign in at `{$prefix}/login` or register at `{$prefix}/register`.",
                'relatedRoutes' => ["{$prefix}/login", "{$prefix}/register", "{$prefix}/account"],
            ],
            'pricing_payment' => [
                'topic' => $topic,
                'title' => $isAr ? 'الأسعار والدفع المحلي في دليلك' : 'Pricing & local payments on Dalilak',
                'answer' => $isAr
                    ? 'تُعرض الأسعار بالعملات المحلية المعتمدة (YER / SAR / USD) بحسب اتفاق الطلب بين العميل ومقدم الخدمة عبر وسائل الاستلام المحلية وإيصالات التحويل الموثّقة داخل الطلب.'
                    : 'Prices are displayed in supported currencies (YER / SAR / USD) and coordinated per order agreement using local transfer methods and verified transfer receipts inside the order.',
                'relatedRoutes' => ["{$prefix}/services", "{$prefix}/service-policy"],
            ],
            'privacy_ai' => [
                'topic' => $topic,
                'title' => $isAr ? 'الخصوصية والمساعد الذكي' : 'Privacy & AI assistant boundaries',
                'answer' => $isAr
                    ? 'المساعد الذكي في دليلك للقراءة فقط، لا يطّلع على بيانات التواصل الخاصة أو وثائق الهوية، ولا يُخزّن محادثاتك في قاعدة البيانات افتراضياً.'
                    : 'Dalilak AI has strictly read-only public catalog access, never exposes private contacts or identity documents, and does not persist chat transcripts in the database by default.',
                'relatedRoutes' => ["{$prefix}/privacy", "{$prefix}/terms"],
            ],
            default => [
                'topic' => 'general',
                'title' => $isAr ? 'عن منصة دليلك للخدمات في اليمن' : 'About Dalilak Services Marketplace',
                'answer' => $isAr
                    ? "دليلك منصة يمنية تربط العملاء بمقدمي الخدمات والمهنيين في البرمجة، التصميم، التعليم، الاستشارات وغيرها. تصفح الخدمات من `{$prefix}/services` أو ابحث من `{$prefix}/search`."
                    : "Dalilak connects customers in Yemen with service providers across software, design, tutoring, consulting, and more. Browse at `{$prefix}/services` or search at `{$prefix}/search`.",
                'relatedRoutes' => ["{$prefix}/services", "{$prefix}/providers", "{$prefix}/categories", "{$prefix}/search"],
            ],
        };
    }

    /**
     * @param  array<string, mixed>  $rawInput
     * @return array<string, mixed>
     */
    private function extractServiceCriteria(array $rawInput, int $limit): array
    {
        $source = is_array($rawInput['slots'] ?? null) ? $rawInput['slots'] : $rawInput;

        $query = trim((string) ($source['query'] ?? $source['needSummary'] ?? ''));
        $specialty = trim((string) ($source['subjectOrSpecialty'] ?? ''));
        if ($specialty !== '' && mb_stripos($query, $specialty) === false) {
            $query = trim($query.' '.$specialty);
        }

        return [
            'queryText' => AiSecurity::sanitizeUserInput($query, 240),
            'categorySlug' => isset($source['categorySlug']) && is_string($source['categorySlug']) ? $source['categorySlug'] : null,
            'subcategorySlug' => isset($source['subcategorySlug']) && is_string($source['subcategorySlug']) ? $source['subcategorySlug'] : null,
            'keywords' => is_array($source['keywords'] ?? null) ? $source['keywords'] : [],
            'deliveryType' => in_array($source['deliveryType'] ?? null, ['in_person', 'remote', 'both'], true) ? $source['deliveryType'] : null,
            'city' => isset($source['city']) && is_string($source['city']) ? $source['city'] : null,
            'area' => isset($source['area']) && is_string($source['area']) ? $source['area'] : null,
            'maxBudget' => isset($source['maxBudget']) && is_numeric($source['maxBudget']) ? (float) $source['maxBudget'] : null,
            'currencyCode' => in_array($source['currencyCode'] ?? null, ['YER', 'USD', 'SAR'], true) ? $source['currencyCode'] : null,
            'limit' => $limit,
        ];
    }

    /** @param  mixed  $value */
    private function containsInjection(mixed $value): bool
    {
        if (is_string($value)) {
            return AiSecurity::detectPromptInjection($value)['flagged'];
        }
        if (is_array($value)) {
            foreach ($value as $item) {
                if ($this->containsInjection($item)) {
                    return true;
                }
            }
        }

        return false;
    }

    /** @return array{ok: false, toolName: string, latencyMs: int, data: null, error: array{code: string, message: string}} */
    private function fail(string $toolName, int $startedAtMs, string $code, string $message): array
    {
        return [
            'ok' => false,
            'toolName' => $toolName,
            'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
            'data' => null,
            'error' => [
                'code' => $code,
                'message' => AiSecurity::redactSecrets($message, 220),
            ],
        ];
    }
}
