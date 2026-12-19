<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\IdentityDocumentSecurity;
use App\Support\ProviderStorageManager;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;

/**
 * Provider Onboarding, Professional Profile, Terms Acceptance & Private Qualification Documents
 * (`F-023`, `F-025`, `T-PRV-02`, `T-PRV-05`, `T-SEC-13`, `T-SEC-14`).
 */
final class ProviderProfileService
{
    public const QUALIFICATION_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

    public const PRIVILEGED_PROVIDER_FIELDS = [
        'verification_status',
        'verificationStatus',
        'verified_at',
        'verifiedAt',
        'verified_by',
        'verifiedBy',
        'verification_notes',
        'verificationNotes',
        'rejection_reason',
        'rejectionReason',
        'identity_verification_status',
        'identityVerificationStatus',
        'identity_verified_at',
        'identityVerifiedAt',
        'identity_submission_id',
        'identitySubmissionId',
        'service_creation_restricted',
        'serviceCreationRestricted',
        'service_publication_restricted',
        'servicePublicationRestricted',
        'service_restriction_reason',
        'serviceRestrictionReason',
        'service_restricted_at',
        'serviceRestrictedAt',
        'service_restricted_by',
        'serviceRestrictedBy',
    ];

    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const SLUG_REGEX = '/^[a-z0-9]+(-[a-z0-9]+)*$/';

    private const DELIVERY_PREFERENCES = ['in_person', 'remote', 'both'];

    private const QUALIFICATION_TYPES = ['academic_degree', 'professional_license', 'certificate', 'training'];

    public function __construct(
        private readonly ProviderReadinessService $readiness,
        private readonly ProviderStorageManager $storage,
    ) {}

    /**
     * Full provider workspace snapshot (profile, provider profile, sanitized qualifications,
     * payment methods count, readiness, own identity status).
     *
     * @return array<string, mixed>
     */
    public function getWorkspace(string $userId): array
    {
        return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId): array {
            $profile = $conn->table('profiles')
                ->where('id', $userId)
                ->first([
                    'id',
                    'full_name',
                    'email',
                    'avatar_url',
                    'phone',
                    'bio',
                    'city',
                    'area',
                    'contact_email',
                    'is_phone_visible',
                    'is_email_visible',
                    'preferred_locale',
                    'role',
                    'is_active',
                    'account_status',
                ]);

            $provider = $conn->selectOne(
                <<<'SQL'
                SELECT
                    pp.*,
                    to_json(pp.skills) AS skills_json
                FROM public.provider_profiles pp
                WHERE pp.user_id = ?
                LIMIT 1
                SQL,
                [$userId],
            );

            $qualifications = [];
            if ($provider !== null) {
                $qualRows = $conn->table('qualifications')
                    ->where('provider_id', $provider->id)
                    ->orderByDesc('created_at')
                    ->get([
                        'id',
                        'provider_id',
                        'title',
                        'institution_name',
                        'credential_type',
                        'issue_year',
                        'document_storage_path',
                        'document_file_name',
                        'verification_status',
                        'verified_at',
                        'rejection_reason',
                        'created_at',
                        'updated_at',
                    ]);

                foreach ($qualRows as $q) {
                    $qualifications[] = $this->formatQualification($q);
                }
            }

            $bundle = $this->readiness->evaluateInConnection($conn, $userId);

            return [
                'profile' => $profile !== null ? [
                    'id' => (string) $profile->id,
                    'fullName' => (string) $profile->full_name,
                    'email' => $profile->email !== null ? (string) $profile->email : null,
                    'avatarUrl' => $profile->avatar_url !== null ? (string) $profile->avatar_url : null,
                    'phone' => $profile->phone !== null ? (string) $profile->phone : null,
                    'bio' => $profile->bio !== null ? (string) $profile->bio : null,
                    'city' => $profile->city !== null ? (string) $profile->city : null,
                    'area' => $profile->area !== null ? (string) $profile->area : null,
                    'contactEmail' => $profile->contact_email !== null ? (string) $profile->contact_email : null,
                    'isPhoneVisible' => (bool) $profile->is_phone_visible,
                    'isEmailVisible' => (bool) $profile->is_email_visible,
                    'preferredLocale' => (string) ($profile->preferred_locale ?? 'ar'),
                    'role' => (string) ($profile->role ?? 'user'),
                    'isActive' => (bool) $profile->is_active,
                    'accountStatus' => (string) ($profile->account_status ?? 'active'),
                ] : null,
                'provider' => $provider !== null ? $this->formatProviderProfile($provider) : null,
                'qualifications' => $qualifications,
                'readiness' => $bundle['readiness'],
                'ownIdentityStatus' => $bundle['ownIdentityStatus'],
            ];
        });
    }

    /**
     * Upserts provider onboarding draft or full professional profile (`F-023`).
     *
     * @param  array<string, mixed>  $data
     * @return array{ok: bool, provider?: array<string, mixed>, readiness?: array<string, mixed>, errorCode?: string, missingFields?: array<int, string>, status?: int}
     */
    public function upsertProfile(string $userId, array $data, bool $isDraft = false): array
    {
        $displayName = trim((string) ($data['displayName'] ?? ''));
        if (mb_strlen($displayName, 'UTF-8') < 2 || mb_strlen($displayName, 'UTF-8') > 120) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $headlineAr = $this->cleanNullableString($data['headlineAr'] ?? null, 160);
        $headlineEn = $this->cleanNullableString($data['headlineEn'] ?? null, 160);
        $bioAr = $this->cleanNullableString($data['bioAr'] ?? null, 2000);
        $bioEn = $this->cleanNullableString($data['bioEn'] ?? null, 2000);
        $primarySpecialization = $this->cleanNullableString($data['primarySpecialization'] ?? null, 120);
        $experienceSummary = $this->cleanNullableString($data['experienceSummary'] ?? null, 2000);
        $city = $this->cleanNullableString($data['city'] ?? null, 80);
        $area = $this->cleanNullableString($data['area'] ?? null, 100);
        $deliveryPreference = strtolower(trim((string) ($data['deliveryPreference'] ?? 'both')));
        if (! in_array($deliveryPreference, self::DELIVERY_PREFERENCES, true)) {
            $deliveryPreference = 'both';
        }
        $yearsOfExperience = max(0, min(70, (int) ($data['yearsOfExperience'] ?? 0)));
        $isAvailable = array_key_exists('isAvailable', $data) ? (bool) $data['isAvailable'] : true;
        $requestedPublish = ! $isDraft && (bool) ($data['isPublished'] ?? false);
        $requestedUnpublish = ! $isDraft && array_key_exists('isPublished', $data) && $data['isPublished'] === false;

        if ($city !== null && mb_strlen($city, 'UTF-8') < 2) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }
        if ($area !== null && mb_strlen($area, 'UTF-8') < 2) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }
        if ($primarySpecialization !== null && mb_strlen($primarySpecialization, 'UTF-8') < 2) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        // Normalize skills array (max 25 tags, <= 50 chars each, deduplicated)
        $rawSkills = is_array($data['skills'] ?? null) ? $data['skills'] : [];
        $skills = [];
        $seenSkills = [];
        foreach ($rawSkills as $s) {
            $clean = trim((string) $s);
            if ($clean === '' || mb_strlen($clean, 'UTF-8') > 50) {
                continue;
            }
            $lower = mb_strtolower($clean, 'UTF-8');
            if (isset($seenSkills[$lower])) {
                continue;
            }
            $seenSkills[$lower] = true;
            $skills[] = $clean;
            if (count($skills) >= 25) {
                break;
            }
        }

        $rawSlug = isset($data['slug']) && is_string($data['slug']) ? strtolower(trim($data['slug'])) : '';
        if ($rawSlug !== '' && preg_match(self::SLUG_REGEX, $rawSlug) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $primaryCategoryId = isset($data['primaryCategoryId']) && is_string($data['primaryCategoryId'])
            && trim($data['primaryCategoryId']) !== ''
            ? trim($data['primaryCategoryId'])
            : null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $displayName,
                $rawSlug,
                $headlineAr,
                $headlineEn,
                $bioAr,
                $bioEn,
                $primaryCategoryId,
                $primarySpecialization,
                $skills,
                $yearsOfExperience,
                $experienceSummary,
                $city,
                $area,
                $deliveryPreference,
                $isAvailable,
                $requestedPublish,
                $requestedUnpublish,
            ): array {
                $existing = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id', 'slug', 'is_published']);

                // Resolve active primary category by UUID or slug if provided
                $resolvedCategoryId = null;
                if ($primaryCategoryId !== null) {
                    $cat = preg_match(self::UUID_REGEX, $primaryCategoryId) === 1
                        ? $conn->table('categories')->where('id', $primaryCategoryId)->where('is_active', true)->first(['id'])
                        : $conn->table('categories')->where('slug', strtolower($primaryCategoryId))->where('is_active', true)->first(['id']);
                    if ($cat === null) {
                        return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
                    }
                    $resolvedCategoryId = (string) $cat->id;
                }

                // Resolve unique slug
                $slug = $rawSlug !== ''
                    ? $rawSlug
                    : ($existing !== null ? (string) $existing->slug : $this->generateUniqueSlug($conn, $displayName, $userId));

                $slugConflict = $conn->table('provider_profiles')
                    ->where('slug', $slug)
                    ->when($existing !== null, fn ($q) => $q->where('id', '!=', $existing->id))
                    ->exists();
                if ($slugConflict) {
                    return ['ok' => false, 'errorCode' => 'SLUG_TAKEN', 'status' => 409];
                }

                // Resolve location_id if city/area match a location row
                $locationId = $this->resolveLocationId($conn, $city, $area);
                $skillsJson = json_encode($skills, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);

                if ($existing === null) {
                    // RLS `provider_profiles_insert_owner` requires initial `is_published = false`!
                    $conn->selectOne(
                        <<<'SQL'
                        INSERT INTO public.provider_profiles (
                            user_id,
                            slug,
                            display_name,
                            headline_ar,
                            headline_en,
                            bio_ar,
                            bio_en,
                            primary_category_id,
                            primary_specialization,
                            skills,
                            years_of_experience,
                            experience_summary,
                            city,
                            area,
                            location_id,
                            delivery_preference,
                            is_available,
                            is_published
                        ) VALUES (
                            ?, ?, ?, ?, ?, ?, ?, ?, ?,
                            ARRAY(SELECT jsonb_array_elements_text(?::jsonb)),
                            ?, ?, ?, ?, ?, ?::public.provider_delivery_preference, ?, false
                        )
                        RETURNING id
                        SQL,
                        [
                            $userId,
                            $slug,
                            $displayName,
                            $headlineAr,
                            $headlineEn,
                            $bioAr,
                            $bioEn,
                            $resolvedCategoryId,
                            $primarySpecialization,
                            $skillsJson,
                            $yearsOfExperience,
                            $experienceSummary,
                            $city,
                            $area,
                            $locationId,
                            $deliveryPreference,
                            $isAvailable,
                        ],
                    );
                } else {
                    $conn->statement(
                        <<<'SQL'
                        UPDATE public.provider_profiles
                        SET
                            slug = ?,
                            display_name = ?,
                            headline_ar = ?,
                            headline_en = ?,
                            bio_ar = ?,
                            bio_en = ?,
                            primary_category_id = ?,
                            primary_specialization = ?,
                            skills = ARRAY(SELECT jsonb_array_elements_text(?::jsonb)),
                            years_of_experience = ?,
                            experience_summary = ?,
                            city = ?,
                            area = ?,
                            location_id = ?,
                            delivery_preference = ?::public.provider_delivery_preference,
                            is_available = ?,
                            updated_at = timezone('utc', now())
                        WHERE id = ? AND user_id = ?
                        SQL,
                        [
                            $slug,
                            $displayName,
                            $headlineAr,
                            $headlineEn,
                            $bioAr,
                            $bioEn,
                            $resolvedCategoryId,
                            $primarySpecialization,
                            $skillsJson,
                            $yearsOfExperience,
                            $experienceSummary,
                            $city,
                            $area,
                            $locationId,
                            $deliveryPreference,
                            $isAvailable,
                            $existing->id,
                            $userId,
                        ],
                    );
                }

                // Backfill empty personal profile city/area if provider entered them during onboarding
                if ($city !== null || $area !== null) {
                    $personal = $conn->table('profiles')->where('id', $userId)->first(['city', 'area']);
                    if ($personal !== null) {
                        $backfill = [];
                        if (($personal->city === null || trim((string) $personal->city) === '') && $city !== null) {
                            $backfill['city'] = $city;
                        }
                        if (($personal->area === null || trim((string) $personal->area) === '') && $area !== null) {
                            $backfill['area'] = $area;
                        }
                        if ($backfill !== []) {
                            $backfill['updated_at'] = now()->utc()->toISOString();
                            $conn->table('profiles')->where('id', $userId)->update($backfill);
                        }
                    }
                }

                // Evaluate server-authoritative readiness before allowing publish
                $bundle = $this->readiness->evaluateInConnection($conn, $userId);
                $readiness = $bundle['readiness'];

                if ($requestedPublish) {
                    $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'publish_provider_profile');
                    if (! $trust['allowed']) {
                        return [
                            'ok' => false,
                            'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                            'details' => [
                                'restrictionType' => $trust['restrictionType'] ?? 'restrict_publish_services',
                                'reasonVisible' => $trust['reasonVisible'] ?? null,
                            ],
                            'status' => 403,
                        ];
                    }

                    if (! $readiness['canPublishService']) {
                        return [
                            'ok' => false,
                            'errorCode' => 'PROFILE_INCOMPLETE_FOR_PUBLISH',
                            'missingFields' => $readiness['missingRequirements'],
                            'readiness' => $readiness,
                            'status' => 422,
                        ];
                    }

                    $conn->table('provider_profiles')
                        ->where('user_id', $userId)
                        ->update([
                            'is_published' => true,
                            'updated_at' => now()->utc()->toISOString(),
                        ]);
                } elseif ($requestedUnpublish && $existing !== null) {
                    $conn->table('provider_profiles')
                        ->where('user_id', $userId)
                        ->update([
                            'is_published' => false,
                            'updated_at' => now()->utc()->toISOString(),
                        ]);
                }

                $saved = $conn->selectOne(
                    'SELECT pp.*, to_json(pp.skills) AS skills_json FROM public.provider_profiles pp WHERE pp.user_id = ? LIMIT 1',
                    [$userId],
                );

                return [
                    'ok' => true,
                    'provider' => $saved !== null ? $this->formatProviderProfile($saved) : null,
                    'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                ];
            });

            if ($result['ok']) {
                PublicCatalogService::invalidatePublicCatalogCaches();
            }

            return $result;
        } catch (QueryException $e) {
            if (str_contains($e->getMessage(), 'provider_profiles_slug_key') || str_contains($e->getMessage(), '23505')) {
                return ['ok' => false, 'errorCode' => 'SLUG_TAKEN', 'status' => 409];
            }
            if (str_contains($e->getMessage(), 'PRIVILEGED_COLUMN')) {
                return ['ok' => false, 'errorCode' => 'PRIVILEGED_FIELD_FORBIDDEN', 'status' => 422];
            }

            throw $e;
        }
    }

    /**
     * Publishes an existing provider onboarding profile once all mandatory readiness checks pass.
     *
     * @return array{ok: bool, provider?: array<string, mixed>, readiness?: array<string, mixed>, publishedDraftServicesCount?: int, errorCode?: string, status?: int}
     */
    public function publishOnboarding(string $userId, bool $publishDraftServices = false): array
    {
        $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $publishDraftServices): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 422];
            }

            $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'publish_provider_profile');
            if (! $trust['allowed']) {
                return [
                    'ok' => false,
                    'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                    'details' => [
                        'restrictionType' => $trust['restrictionType'] ?? 'restrict_publish_services',
                        'reasonVisible' => $trust['reasonVisible'] ?? null,
                    ],
                    'status' => 403,
                ];
            }

            $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];
            if (! $readiness['canPublishService']) {
                return [
                    'ok' => false,
                    'errorCode' => 'PROFILE_INCOMPLETE_FOR_PUBLISH',
                    'readiness' => $readiness,
                    'status' => 422,
                ];
            }

            $conn->table('provider_profiles')
                ->where('id', $provider->id)
                ->where('user_id', $userId)
                ->update([
                    'is_published' => true,
                    'updated_at' => now()->utc()->toISOString(),
                ]);

            $publishedCount = 0;
            if ($publishDraftServices) {
                $drafts = $conn->table('services')
                    ->where('provider_id', $provider->id)
                    ->where('status', 'draft')
                    ->get(['id', 'delivery_type', 'price_amount']);

                foreach ($drafts as $draft) {
                    try {
                        $conn->table('services')
                            ->where('id', $draft->id)
                            ->where('provider_id', $provider->id)
                            ->update([
                                'status' => 'published',
                                'is_active' => true,
                                'updated_at' => now()->utc()->toISOString(),
                            ]);
                        $publishedCount++;
                    } catch (\Throwable) {
                        // Keep draft if a specific service violates payment-method or constraint rules
                    }
                }
            }

            $saved = $conn->selectOne(
                'SELECT pp.*, to_json(pp.skills) AS skills_json FROM public.provider_profiles pp WHERE pp.user_id = ? LIMIT 1',
                [$userId],
            );

            return [
                'ok' => true,
                'provider' => $saved !== null ? $this->formatProviderProfile($saved) : null,
                'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                'publishedDraftServicesCount' => $publishedCount,
            ];
        });

        if ($result['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $result;
    }

    /**
     * Toggles `isAvailable` and/or `isPublished` (enforcing readiness on publish).
     *
     * @return array{ok: bool, provider?: array<string, mixed>, readiness?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function toggleStatus(string $userId, ?bool $isAvailable, ?bool $isPublished): array
    {
        $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $isAvailable, $isPublished): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id', 'is_available', 'is_published']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 404];
            }

            if ($isPublished === true) {
                $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'publish_provider_profile');
                if (! $trust['allowed']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                        'details' => [
                            'restrictionType' => $trust['restrictionType'] ?? 'restrict_publish_services',
                            'reasonVisible' => $trust['reasonVisible'] ?? null,
                        ],
                        'status' => 403,
                    ];
                }

                $readiness = $this->readiness->evaluateInConnection($conn, $userId)['readiness'];
                if (! $readiness['canPublishService']) {
                    return [
                        'ok' => false,
                        'errorCode' => 'PROFILE_INCOMPLETE_FOR_PUBLISH',
                        'readiness' => $readiness,
                        'status' => 422,
                    ];
                }
            }

            $update = ['updated_at' => now()->utc()->toISOString()];
            if ($isAvailable !== null) {
                $update['is_available'] = $isAvailable;
            }
            if ($isPublished !== null) {
                $update['is_published'] = $isPublished;
            }

            $conn->table('provider_profiles')
                ->where('id', $provider->id)
                ->where('user_id', $userId)
                ->update($update);

            $saved = $conn->selectOne(
                'SELECT pp.*, to_json(pp.skills) AS skills_json FROM public.provider_profiles pp WHERE pp.user_id = ? LIMIT 1',
                [$userId],
            );

            return [
                'ok' => true,
                'provider' => $saved !== null ? $this->formatProviderProfile($saved) : null,
                'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
            ];
        });

        if ($result['ok']) {
            PublicCatalogService::invalidatePublicCatalogCaches();
        }

        return $result;
    }

    /**
     * Records versioned provider terms acceptance via `public.accept_provider_terms(text)`.
     *
     * @return array{ok: bool, acceptedAt?: string, termsVersion?: string, readiness?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function acceptTerms(string $userId, ?string $termsVersion = null): array
    {
        try {
            return ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $termsVersion): array {
                $cleanVersion = $termsVersion !== null && trim($termsVersion) !== '' ? trim($termsVersion) : null;
                $raw = $conn->scalar('SELECT public.accept_provider_terms(?)', [$cleanVersion]);
                $decoded = is_string($raw) ? json_decode($raw, true) : null;

                if (! is_array($decoded)) {
                    return ['ok' => false, 'errorCode' => 'SAVE_FAILED', 'status' => 500];
                }

                return [
                    'ok' => true,
                    'acceptedAt' => (string) ($decoded['provider_terms_accepted_at'] ?? now()->utc()->toISOString()),
                    'termsVersion' => (string) ($decoded['provider_terms_version'] ?? ProviderReadinessService::CURRENT_TERMS_VERSION),
                    'readiness' => $this->readiness->evaluateInConnection($conn, $userId)['readiness'],
                ];
            });
        } catch (QueryException $e) {
            $msg = $e->getMessage();
            if (str_contains($msg, 'TERMS_VERSION_MISMATCH')) {
                return ['ok' => false, 'errorCode' => 'TERMS_VERSION_MISMATCH', 'status' => 422];
            }
            if (str_contains($msg, 'PROVIDER_PROFILE_REQUIRED')) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 422];
            }
            if (str_contains($msg, 'FORBIDDEN')) {
                return ['ok' => false, 'errorCode' => 'FORBIDDEN', 'status' => 403];
            }

            throw $e;
        }
    }

    /**
     * Adds a provider qualification + optional private supporting document (`F-025`, `T-PRV-05`).
     *
     * @param  array<string, mixed>  $fields
     * @return array{ok: bool, qualification?: array<string, mixed>, errorCode?: string, status?: int}
     */
    public function addQualification(string $userId, array $fields, ?UploadedFile $document = null): array
    {
        $title = trim((string) ($fields['title'] ?? ''));
        $institutionName = trim((string) ($fields['institutionName'] ?? ''));
        $credentialType = strtolower(trim((string) ($fields['credentialType'] ?? 'certificate')));
        $issueYear = isset($fields['issueYear']) && $fields['issueYear'] !== '' && $fields['issueYear'] !== null
            ? (int) $fields['issueYear']
            : null;

        if (
            mb_strlen($title, 'UTF-8') < 2 || mb_strlen($title, 'UTF-8') > 160
            || mb_strlen($institutionName, 'UTF-8') < 2 || mb_strlen($institutionName, 'UTF-8') > 160
            || ! in_array($credentialType, self::QUALIFICATION_TYPES, true)
            || ($issueYear !== null && ($issueYear < 1950 || $issueYear > 2100))
        ) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $validatedDoc = null;
        if ($document !== null) {
            if (! $document->isValid()) {
                return ['ok' => false, 'errorCode' => 'DOCUMENT_INVALID_TYPE', 'status' => 422];
            }
            $bytes = file_get_contents($document->getRealPath());
            if (! is_string($bytes) || $bytes === '') {
                return ['ok' => false, 'errorCode' => 'DOCUMENT_INVALID_TYPE', 'status' => 422];
            }
            if (strlen($bytes) > IdentityDocumentSecurity::MAX_FILE_BYTES) {
                return ['ok' => false, 'errorCode' => 'DOCUMENT_TOO_LARGE', 'status' => 422];
            }
            $origName = (string) $document->getClientOriginalName();
            if (IdentityDocumentSecurity::hasDangerousDoubleExtension($origName)) {
                return ['ok' => false, 'errorCode' => 'DOCUMENT_INVALID_TYPE', 'status' => 422];
            }
            $mime = IdentityDocumentSecurity::detectSupportingDocumentMimeFromMagicBytes($bytes);
            if ($mime === null || IdentityDocumentSecurity::containsDangerousPolyglotPayload($bytes)) {
                return ['ok' => false, 'errorCode' => 'DOCUMENT_INVALID_TYPE', 'status' => 422];
            }
            $ext = IdentityDocumentSecurity::MIME_TO_EXTENSION[$mime] ?? 'pdf';
            $validatedDoc = [
                'bytes' => $bytes,
                'mime' => $mime,
                'ext' => $ext,
                'fileName' => IdentityDocumentSecurity::sanitizeFileName($origName, 'qualification', $ext),
            ];
        }

        $uploadedPath = null;

        try {
            $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use (
                $userId,
                $title,
                $institutionName,
                $credentialType,
                $issueYear,
                $validatedDoc,
                &$uploadedPath,
            ): array {
                $provider = $conn->table('provider_profiles')
                    ->where('user_id', $userId)
                    ->first(['id']);

                if ($provider === null) {
                    return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 422];
                }

                $docPath = null;
                $docFileName = null;
                if ($validatedDoc !== null) {
                    $uploadedPath = ProviderStorageManager::buildOwnerScopedPath($userId, $validatedDoc['ext']);
                    $this->storage->storeAndRecord(
                        $conn,
                        ProviderStorageManager::BUCKET_PROVIDER_DOCUMENTS,
                        $uploadedPath,
                        $validatedDoc['bytes'],
                        $validatedDoc['mime'],
                    );
                    $docPath = $uploadedPath;
                    $docFileName = $validatedDoc['fileName'];
                }

                $inserted = $conn->selectOne(
                    <<<'SQL'
                    INSERT INTO public.qualifications (
                        provider_id,
                        title,
                        institution_name,
                        credential_type,
                        issue_year,
                        document_storage_path,
                        document_file_name
                    ) VALUES (?, ?, ?, ?::public.qualification_type, ?, ?, ?)
                    RETURNING id, provider_id, title, institution_name, credential_type, issue_year, document_storage_path, document_file_name, verification_status, verified_at, rejection_reason, created_at, updated_at
                    SQL,
                    [
                        $provider->id,
                        $title,
                        $institutionName,
                        $credentialType,
                        $issueYear,
                        $docPath,
                        $docFileName,
                    ],
                );

                return $inserted !== null
                    ? ['ok' => true, 'qualification' => $this->formatQualification($inserted)]
                    : ['ok' => false, 'errorCode' => 'SAVE_FAILED', 'status' => 500];
            });

            if (! $result['ok'] && $uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PROVIDER_DOCUMENTS, [$uploadedPath]);
            }

            return $result;
        } catch (\Throwable $e) {
            if ($uploadedPath !== null) {
                $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PROVIDER_DOCUMENTS, [$uploadedPath]);
            }

            throw $e;
        }
    }

    /**
     * Deletes a qualification owned by the actor and cleans up its private supporting file.
     *
     * @return array{ok: bool, id?: string, errorCode?: string, status?: int}
     */
    public function deleteQualification(string $userId, string $qualificationId): array
    {
        $normalizedId = strtolower(trim($qualificationId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        $docPathToCleanup = null;

        $result = ActorContext::runAs($userId, function (ConnectionInterface $conn) use ($userId, $normalizedId, &$docPathToCleanup): array {
            $provider = $conn->table('provider_profiles')
                ->where('user_id', $userId)
                ->first(['id']);

            if ($provider === null) {
                return ['ok' => false, 'errorCode' => 'PROVIDER_PROFILE_REQUIRED', 'status' => 403];
            }

            $existing = $conn->table('qualifications')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->first(['id', 'document_storage_path']);

            if ($existing === null) {
                return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
            }

            if ($existing->document_storage_path !== null && trim((string) $existing->document_storage_path) !== '') {
                $docPathToCleanup = (string) $existing->document_storage_path;
            }

            $conn->table('qualifications')
                ->where('id', $normalizedId)
                ->where('provider_id', $provider->id)
                ->delete();

            return ['ok' => true, 'id' => $normalizedId];
        });

        if ($result['ok'] && $docPathToCleanup !== null) {
            $this->storage->rollbackUncommitted($userId, ProviderStorageManager::BUCKET_PROVIDER_DOCUMENTS, [$docPathToCleanup]);
        }

        return $result;
    }

    /**
     * Issues a short-lived (300s) HMAC signed URL to stream a private qualification document.
     * Strictly verifies actor is either the document owner OR authorized staff (`providers:read` / moderator).
     *
     * @return array{ok: bool, signedUrl?: string, expiresInSeconds?: int, errorCode?: string, status?: int}
     */
    public function issueQualificationDocumentSignedUrl(string $actorId, string $qualificationId): array
    {
        $normalizedId = strtolower(trim($qualificationId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1) {
            return ['ok' => false, 'errorCode' => 'VALIDATION_ERROR', 'status' => 422];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $normalizedId): array {
            $qual = $conn->selectOne(
                <<<'SQL'
                SELECT
                    q.id,
                    q.document_storage_path,
                    q.document_file_name,
                    pp.user_id AS owner_user_id
                FROM public.qualifications q
                INNER JOIN public.provider_profiles pp ON pp.id = q.provider_id
                WHERE q.id = ?
                LIMIT 1
                SQL,
                [$normalizedId],
            );

            if ($qual === null) {
                // RLS hides rows from unauthorized non-owners, returning null -> 403/404
                return ['ok' => false, 'errorCode' => 'FORBIDDEN', 'status' => 403];
            }

            $ownerUserId = strtolower((string) $qual->owner_user_id);
            $isOwner = $ownerUserId === strtolower($actorId);

            if (! $isOwner) {
                $canStaffRead = (bool) $conn->scalar("SELECT public.has_admin_permission('providers:read')");
                if (! $canStaffRead) {
                    return ['ok' => false, 'errorCode' => 'FORBIDDEN', 'status' => 403];
                }
            }

            $storagePath = trim((string) ($qual->document_storage_path ?? ''));
            if ($storagePath === '') {
                return ['ok' => false, 'errorCode' => 'NOT_FOUND', 'status' => 404];
            }

            // Verify path is strictly bound to the qualification owner's folder
            if (! str_starts_with(strtolower($storagePath), $ownerUserId.'/')) {
                return ['ok' => false, 'errorCode' => 'FORBIDDEN', 'status' => 403];
            }

            $expiresAt = now()->addSeconds(self::QUALIFICATION_SIGNED_URL_TTL_SECONDS);
            $signedUrl = URL::temporarySignedRoute(
                'storage.provider-documents.show',
                $expiresAt,
                [
                    'qualificationId' => $normalizedId,
                    'actor' => strtolower($actorId),
                ],
            );

            $ext = strtolower(pathinfo($storagePath, PATHINFO_EXTENSION));
            $mimeType = match ($ext) {
                'jpg', 'jpeg' => 'image/jpeg',
                'png' => 'image/png',
                'webp' => 'image/webp',
                default => 'application/pdf',
            };
            $fileName = trim((string) ($qual->document_file_name ?? '')) ?: basename($storagePath);

            return [
                'ok' => true,
                'signedUrl' => $signedUrl,
                'fileName' => $fileName,
                'mimeType' => $mimeType,
                'expiresInSeconds' => self::QUALIFICATION_SIGNED_URL_TTL_SECONDS,
                'expiresAt' => $expiresAt->utc()->toISOString(),
            ];
        });
    }

    /**
     * Reads private qualification bytes for an already-signature-verified request.
     *
     * @return array{ok: bool, bytes?: string, mimeType?: string, fileName?: string, status?: int}
     */
    public function readSignedQualificationDocument(string $actorId, string $qualificationId): array
    {
        $normalizedId = strtolower(trim($qualificationId));
        if (preg_match(self::UUID_REGEX, $normalizedId) !== 1 || preg_match(self::UUID_REGEX, $actorId) !== 1) {
            return ['ok' => false, 'status' => 404];
        }

        $record = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $normalizedId): ?object {
            $qual = $conn->selectOne(
                <<<'SQL'
                SELECT q.document_storage_path, q.document_file_name, pp.user_id AS owner_user_id
                FROM public.qualifications q
                INNER JOIN public.provider_profiles pp ON pp.id = q.provider_id
                WHERE q.id = ?
                LIMIT 1
                SQL,
                [$normalizedId],
            );

            if ($qual === null) {
                return null;
            }

            $ownerUserId = strtolower((string) $qual->owner_user_id);
            if ($ownerUserId !== strtolower($actorId)) {
                $canStaffRead = (bool) $conn->scalar("SELECT public.has_admin_permission('providers:read')");
                if (! $canStaffRead) {
                    return null;
                }
            }

            return $qual;
        });

        if ($record === null || trim((string) ($record->document_storage_path ?? '')) === '') {
            return ['ok' => false, 'status' => 403];
        }

        $path = (string) $record->document_storage_path;
        $bytes = $this->storage->readPrivateBytes(ProviderStorageManager::BUCKET_PROVIDER_DOCUMENTS, $path);
        if ($bytes === null) {
            return ['ok' => false, 'status' => 404];
        }

        $mime = IdentityDocumentSecurity::detectSupportingDocumentMimeFromMagicBytes($bytes) ?? 'application/octet-stream';
        $fileName = trim((string) ($record->document_file_name ?? '')) ?: basename($path);

        return [
            'ok' => true,
            'bytes' => $bytes,
            'mimeType' => $mime,
            'fileName' => $fileName,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function formatProviderProfile(object $row): array
    {
        $skills = [];
        if (is_string($row->skills_json ?? null)) {
            $decoded = json_decode($row->skills_json, true);
            if (is_array($decoded)) {
                $skills = array_values(array_filter(array_map('strval', $decoded)));
            }
        }

        return [
            'id' => (string) $row->id,
            'userId' => (string) $row->user_id,
            'slug' => (string) $row->slug,
            'displayName' => (string) $row->display_name,
            'headlineAr' => $row->headline_ar !== null ? (string) $row->headline_ar : null,
            'headlineEn' => $row->headline_en !== null ? (string) $row->headline_en : null,
            'bioAr' => $row->bio_ar !== null ? (string) $row->bio_ar : null,
            'bioEn' => $row->bio_en !== null ? (string) $row->bio_en : null,
            'primaryCategoryId' => $row->primary_category_id !== null ? (string) $row->primary_category_id : null,
            'primarySpecialization' => $row->primary_specialization !== null ? (string) $row->primary_specialization : null,
            'skills' => $skills,
            'yearsOfExperience' => (int) ($row->years_of_experience ?? 0),
            'experienceSummary' => $row->experience_summary !== null ? (string) $row->experience_summary : null,
            'city' => $row->city !== null ? (string) $row->city : null,
            'area' => $row->area !== null ? (string) $row->area : null,
            'locationId' => $row->location_id !== null ? (string) $row->location_id : null,
            'deliveryPreference' => (string) ($row->delivery_preference ?? 'both'),
            'verificationStatus' => (string) ($row->verification_status ?? 'unverified'),
            'verifiedAt' => $row->verified_at !== null ? (string) $row->verified_at : null,
            'identityVerificationStatus' => (string) ($row->identity_verification_status ?? 'not_submitted'),
            'identityVerifiedAt' => $row->identity_verified_at !== null ? (string) $row->identity_verified_at : null,
            'providerTermsAcceptedAt' => $row->provider_terms_accepted_at !== null ? (string) $row->provider_terms_accepted_at : null,
            'providerTermsVersion' => $row->provider_terms_version !== null ? (string) $row->provider_terms_version : null,
            'serviceCreationRestricted' => (bool) ($row->service_creation_restricted ?? false),
            'servicePublicationRestricted' => (bool) ($row->service_publication_restricted ?? false),
            'serviceRestrictionReason' => $row->service_restriction_reason !== null ? (string) $row->service_restriction_reason : null,
            'serviceRestrictedAt' => $row->service_restricted_at !== null ? (string) $row->service_restricted_at : null,
            'isAvailable' => (bool) ($row->is_available ?? true),
            'isPublished' => (bool) ($row->is_published ?? false),
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
        ];
    }

    /**
     * Intentionally omits raw `document_storage_path` — exposes `hasSupportingDocument` boolean only (`T-SEC-14`).
     *
     * @return array<string, mixed>
     */
    public function formatQualification(object $row): array
    {
        return [
            'id' => (string) $row->id,
            'providerId' => (string) $row->provider_id,
            'title' => (string) $row->title,
            'institutionName' => (string) $row->institution_name,
            'credentialType' => (string) $row->credential_type,
            'issueYear' => $row->issue_year !== null ? (int) $row->issue_year : null,
            'hasSupportingDocument' => $row->document_storage_path !== null && trim((string) $row->document_storage_path) !== '',
            'documentFileName' => $row->document_file_name !== null ? (string) $row->document_file_name : null,
            'verificationStatus' => (string) $row->verification_status,
            'verifiedAt' => $row->verified_at !== null ? (string) $row->verified_at : null,
            'rejectionReason' => $row->rejection_reason !== null ? (string) $row->rejection_reason : null,
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
        ];
    }

    private function cleanNullableString(mixed $value, int $maxLength): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $trimmed = trim($value);
        if ($trimmed === '') {
            return null;
        }

        return mb_substr($trimmed, 0, $maxLength, 'UTF-8');
    }

    private function generateUniqueSlug(ConnectionInterface $conn, string $displayName, string $userId): string
    {
        $base = Str::slug($displayName);
        $userSuffix = strtolower(substr(str_replace('-', '', $userId), 0, 8));
        if ($base === '' || preg_match(self::SLUG_REGEX, $base) !== 1) {
            return 'provider-'.$userSuffix;
        }

        // Always append caller-scoped suffix on auto-generated slugs so unpublished rows
        // hidden by RLS from other providers can never cause a spurious 23505 slug collision.
        $candidate = substr($base, 0, 50).'-'.$userSuffix;
        if (! $conn->table('provider_profiles')->where('slug', $candidate)->exists()) {
            return $candidate;
        }

        for ($i = 0; $i < 5; $i++) {
            $withSuffix = substr($base, 0, 44).'-'.strtolower(Str::random(8));
            if (! $conn->table('provider_profiles')->where('slug', $withSuffix)->exists()) {
                return $withSuffix;
            }
        }

        return 'provider-'.strtolower(Str::random(10));
    }

    private function resolveLocationId(ConnectionInterface $conn, ?string $city, ?string $area): ?string
    {
        if ($city === null) {
            return null;
        }

        $cityRow = $conn->table('locations')
            ->where('is_active', true)
            ->where('level', 'city')
            ->where(function ($q) use ($city): void {
                $q->whereRaw('lower(name_ar) = lower(?)', [$city])
                    ->orWhereRaw('lower(name_en) = lower(?)', [$city]);
            })
            ->first(['id']);

        if ($cityRow === null) {
            return null;
        }

        if ($area !== null) {
            $districtRow = $conn->table('locations')
                ->where('is_active', true)
                ->where('level', 'district')
                ->where('parent_id', $cityRow->id)
                ->where(function ($q) use ($area): void {
                    $q->whereRaw('lower(name_ar) = lower(?)', [$area])
                        ->orWhereRaw('lower(name_en) = lower(?)', [$area]);
                })
                ->first(['id']);

            if ($districtRow !== null) {
                return (string) $districtRow->id;
            }
        }

        return (string) $cityRow->id;
    }
}
