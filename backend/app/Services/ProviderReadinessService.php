<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\PaymentMethodValidator;
use Illuminate\Database\ConnectionInterface;

/**
 * Authoritative Server-Side Provider Readiness Engine (`F-024`, `T-PRV-03`, `T-PRV-04`).
 *
 * 1:1 parity with `src/features/providers/readiness.ts` and `readiness-server.ts`:
 * - Strictly derives all state from PostgreSQL using the authenticated actor's UUID.
 * - Ignores any client-supplied providerId, status, or readiness override flags.
 * - Evaluates 8 mandatory requirements determining `completionPercentage`,
 *   `canCreateService`, and `canPublishService`.
 * - Optional enhancements (qualifications, portfolio, experience) NEVER inflate
 *   mandatory percentage or block service creation/publication.
 * - `pending_admin` requirements ALWAYS return `actionHref: null`.
 * - Active providers ALWAYS keep `canAccessExistingOrders: true` even when restricted.
 */
final class ProviderReadinessService
{
    public const CURRENT_TERMS_VERSION = '2026-12-v1';

    public const MIN_DISPLAY_NAME_LENGTH = 2;

    public const MIN_HEADLINE_LENGTH = 5;

    public const MIN_PROVIDER_BIO_LENGTH = 20;

    public const MIN_SPECIALIZATION_LENGTH = 2;

    private const IDENTITY_STATUSES = [
        'not_submitted',
        'submitted',
        'screening_pending',
        'screening_completed',
        'under_review',
        'resubmission_required',
        'approved',
        'rejected',
    ];

    private const PENDING_IDENTITY_STATUSES = [
        'submitted' => true,
        'screening_pending' => true,
        'screening_completed' => true,
        'under_review' => true,
    ];

    /**
     * Authoritative server-side readiness + sanitized own identity status for the authenticated actor.
     *
     * @return array{readiness: array<string, mixed>, ownIdentityStatus: array<string, mixed>}
     */
    public function evaluateWithIdentityForUser(string $userId): array
    {
        return ActorContext::runAs($userId, fn (ConnectionInterface $conn): array => $this->evaluateInConnection($conn, $userId));
    }

    /**
     * @return array<string, mixed>
     */
    public function evaluateForUser(string $userId): array
    {
        return $this->evaluateWithIdentityForUser($userId)['readiness'];
    }

    /**
     * Evaluates readiness & own identity status inside an existing actor-scoped connection.
     *
     * @return array{readiness: array<string, mixed>, ownIdentityStatus: array<string, mixed>}
     */
    public function evaluateInConnection(ConnectionInterface $conn, string $userId): array
    {
        $profile = $conn->table('profiles')
            ->where('id', $userId)
            ->first(['id', 'full_name', 'is_active', 'account_status']);

        $provider = $conn->selectOne(
            <<<'SQL'
            SELECT
                pp.id,
                pp.user_id,
                pp.display_name,
                pp.city,
                pp.area,
                pp.primary_category_id,
                pp.primary_specialization,
                pp.headline_ar,
                pp.headline_en,
                pp.bio_ar,
                pp.bio_en,
                to_json(pp.skills) AS skills_json,
                pp.years_of_experience,
                pp.experience_summary,
                pp.identity_verification_status,
                pp.identity_verified_at,
                pp.provider_terms_accepted_at,
                pp.provider_terms_version,
                pp.service_creation_restricted,
                pp.service_publication_restricted,
                pp.service_restriction_reason,
                pp.service_restricted_at
            FROM public.provider_profiles pp
            WHERE pp.user_id = ?
            LIMIT 1
            SQL,
            [$userId],
        );

        $policy = $this->resolveReadinessPolicy($conn);

        $isAccountActive = $profile !== null
            && (bool) $profile->is_active === true
            && (string) ($profile->account_status ?? 'active') !== 'suspended';

        if ($provider === null) {
            return [
                'readiness' => $this->evaluate([
                    'hasProviderProfile' => false,
                    'providerId' => null,
                    'isAccountActive' => $isAccountActive,
                    'accountStatus' => $profile !== null ? (string) ($profile->account_status ?? 'active') : 'suspended',
                    'fullName' => $profile !== null ? ($profile->full_name !== null ? (string) $profile->full_name : null) : null,
                    'currentTermsVersion' => $policy['currentTermsVersion'],
                    'requirePaymentMethod' => $policy['requirePaymentMethod'],
                ]),
                'ownIdentityStatus' => [
                    'hasProviderProfile' => false,
                    'providerId' => null,
                    'status' => 'not_submitted',
                    'verifiedAt' => null,
                    'totalVersions' => 0,
                    'canSubmit' => false,
                    'submission' => null,
                ],
            ];
        }

        $isPrimaryCategoryActive = false;
        if ($provider->primary_category_id !== null) {
            $cat = $conn->table('categories')
                ->where('id', $provider->primary_category_id)
                ->first(['id', 'is_active']);
            $isPrimaryCategoryActive = $cat !== null && (bool) $cat->is_active;
        }

        $activeMethods = $conn->table('provider_payment_methods')
            ->where('provider_id', $provider->id)
            ->where('is_active', true)
            ->get(['id', 'method_type', 'provider_name', 'beneficiary_name', 'account_identifier', 'is_active']);

        $validActiveMethodsCount = PaymentMethodValidator::countValidActiveMethods($activeMethods);

        $qualificationsCount = (int) $conn->table('qualifications')
            ->where('provider_id', $provider->id)
            ->count();

        $portfolioCount = (int) $conn->table('portfolio_items')
            ->where('provider_id', $provider->id)
            ->count();

        $serviceRows = $conn->table('services')
            ->where('provider_id', $provider->id)
            ->get(['id', 'status', 'is_active']);

        $publishedServicesCount = 0;
        $draftServicesCount = 0;
        $inactiveServicesCount = 0;
        foreach ($serviceRows as $svc) {
            $st = $svc->status !== null ? (string) $svc->status : ((bool) $svc->is_active ? 'published' : 'inactive');
            if ($st === 'published') {
                $publishedServicesCount++;
            } elseif ($st === 'draft') {
                $draftServicesCount++;
            } else {
                $inactiveServicesCount++;
            }
        }

        $ownIdentityRaw = null;
        try {
            $rawJson = $conn->scalar('SELECT public.get_provider_own_identity_status()');
            if (is_string($rawJson) && $rawJson !== '') {
                $decoded = json_decode($rawJson, true);
                if (is_array($decoded)) {
                    $ownIdentityRaw = $decoded;
                }
            }
        } catch (\Throwable) {
            $ownIdentityRaw = null;
        }

        $ownIdentityStatus = $this->formatOwnIdentityStatus($ownIdentityRaw, $provider);

        $rejectionReason = null;
        $resubmissionInstructions = null;
        if (is_array($ownIdentityStatus['submission'] ?? null)) {
            $rejectionReason = $ownIdentityStatus['submission']['rejectionReason'] ?? null;
            $resubmissionInstructions = $ownIdentityStatus['submission']['resubmissionInstructions'] ?? null;
        }

        $skills = [];
        if (is_string($provider->skills_json ?? null)) {
            $decodedSkills = json_decode($provider->skills_json, true);
            if (is_array($decodedSkills)) {
                $skills = array_values(array_filter(array_map('strval', $decodedSkills)));
            }
        }

        $readiness = $this->evaluate([
            'hasProviderProfile' => true,
            'providerId' => (string) $provider->id,
            'isAccountActive' => $isAccountActive,
            'accountStatus' => $profile !== null ? (string) ($profile->account_status ?? 'active') : 'suspended',
            'fullName' => $profile?->full_name !== null ? (string) $profile->full_name : null,
            'displayName' => $provider->display_name !== null ? (string) $provider->display_name : null,
            'city' => $provider->city !== null ? (string) $provider->city : null,
            'area' => $provider->area !== null ? (string) $provider->area : null,
            'primaryCategoryId' => $provider->primary_category_id !== null ? (string) $provider->primary_category_id : null,
            'isPrimaryCategoryActive' => $isPrimaryCategoryActive,
            'primarySpecialization' => $provider->primary_specialization !== null ? (string) $provider->primary_specialization : null,
            'headlineAr' => $provider->headline_ar !== null ? (string) $provider->headline_ar : null,
            'headlineEn' => $provider->headline_en !== null ? (string) $provider->headline_en : null,
            'bioAr' => $provider->bio_ar !== null ? (string) $provider->bio_ar : null,
            'bioEn' => $provider->bio_en !== null ? (string) $provider->bio_en : null,
            'skills' => $skills,
            'identityVerificationStatus' => (string) ($provider->identity_verification_status ?? 'not_submitted'),
            'identityRejectionReason' => $rejectionReason,
            'identityResubmissionInstructions' => $resubmissionInstructions,
            'providerTermsAcceptedAt' => $provider->provider_terms_accepted_at !== null ? (string) $provider->provider_terms_accepted_at : null,
            'providerTermsVersion' => $provider->provider_terms_version !== null ? (string) $provider->provider_terms_version : null,
            'currentTermsVersion' => $policy['currentTermsVersion'],
            'requirePaymentMethod' => $policy['requirePaymentMethod'],
            'activePaymentMethodsCount' => $validActiveMethodsCount,
            'serviceCreationRestricted' => (bool) ($provider->service_creation_restricted ?? false),
            'servicePublicationRestricted' => (bool) ($provider->service_publication_restricted ?? false),
            'serviceRestrictionReason' => $provider->service_restriction_reason !== null ? (string) $provider->service_restriction_reason : null,
            'serviceRestrictedAt' => $provider->service_restricted_at !== null ? (string) $provider->service_restricted_at : null,
            'qualificationsCount' => $qualificationsCount,
            'portfolioCount' => $portfolioCount,
            'yearsOfExperience' => (int) ($provider->years_of_experience ?? 0),
            'experienceSummary' => $provider->experience_summary !== null ? (string) $provider->experience_summary : null,
            'publishedServicesCount' => $publishedServicesCount,
            'draftServicesCount' => $draftServicesCount,
            'inactiveServicesCount' => $inactiveServicesCount,
        ]);

        return [
            'readiness' => $readiness,
            'ownIdentityStatus' => $ownIdentityStatus,
        ];
    }

    /**
     * Pure deterministic evaluator matching `evaluateProviderReadiness` in `readiness.ts` 1:1.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function evaluate(array $input): array
    {
        $currentTermsVersion = trim((string) ($input['currentTermsVersion'] ?? '')) ?: self::CURRENT_TERMS_VERSION;
        $requirePaymentMethod = ($input['requirePaymentMethod'] ?? true) !== false;
        $hasProviderProfile = (bool) ($input['hasProviderProfile'] ?? false);

        // 1. Active account
        $accountStatus = $input['accountStatus'] ?? null;
        $isAccountActive = (bool) ($input['isAccountActive'] ?? false)
            && ($accountStatus === null || $accountStatus === 'active');

        // 2. Personal info
        $hasPersonalInfo = mb_strlen(trim((string) ($input['fullName'] ?? '')), 'UTF-8') >= 2;

        // 3. Professional info
        $rawSkills = is_array($input['skills'] ?? null) ? $input['skills'] : [];
        $cleanSkills = [];
        foreach ($rawSkills as $skill) {
            $trimmed = trim((string) $skill);
            if ($trimmed !== '') {
                $cleanSkills[] = $trimmed;
            }
        }
        $hasDisplayName = mb_strlen(trim((string) ($input['displayName'] ?? '')), 'UTF-8') >= self::MIN_DISPLAY_NAME_LENGTH;
        $hasLocation = mb_strlen(trim((string) ($input['city'] ?? '')), 'UTF-8') >= 2
            && mb_strlen(trim((string) ($input['area'] ?? '')), 'UTF-8') >= 2;
        $hasHeadline = mb_strlen(trim((string) ($input['headlineAr'] ?? '')), 'UTF-8') >= self::MIN_HEADLINE_LENGTH
            || mb_strlen(trim((string) ($input['headlineEn'] ?? '')), 'UTF-8') >= self::MIN_HEADLINE_LENGTH;
        $hasBio = mb_strlen(trim((string) ($input['bioAr'] ?? '')), 'UTF-8') >= self::MIN_PROVIDER_BIO_LENGTH
            || mb_strlen(trim((string) ($input['bioEn'] ?? '')), 'UTF-8') >= self::MIN_PROVIDER_BIO_LENGTH;
        $hasSkills = count($cleanSkills) >= 1;
        $hasProfessionalInfo = $hasProviderProfile && $hasDisplayName && $hasLocation && $hasHeadline && $hasBio && $hasSkills;

        // 4. Specialization & active primary category
        $hasPrimaryCategoryId = trim((string) ($input['primaryCategoryId'] ?? '')) !== '';
        $isPrimaryCategoryActive = array_key_exists('isPrimaryCategoryActive', $input)
            ? (bool) $input['isPrimaryCategoryActive']
            : $hasPrimaryCategoryId;
        $hasPrimarySpecialization = mb_strlen(trim((string) ($input['primarySpecialization'] ?? '')), 'UTF-8') >= self::MIN_SPECIALIZATION_LENGTH;
        $hasValidSpecializationCategory = $hasProviderProfile && $hasPrimaryCategoryId && $isPrimaryCategoryActive && $hasPrimarySpecialization;
        $specializationDetailCode = $hasValidSpecializationCategory
            ? 'specialization_category_complete'
            : ($hasPrimaryCategoryId && ! $isPrimaryCategoryActive
                ? 'category_inactive'
                : 'specialization_category_incomplete');

        // 5. Approved identity verification
        $rawIdentity = (string) ($input['identityVerificationStatus'] ?? 'not_submitted');
        $identityStatus = in_array($rawIdentity, self::IDENTITY_STATUSES, true) ? $rawIdentity : 'not_submitted';
        $identityReasonText = null;
        $identityActionHref = null;

        if ($identityStatus === 'approved') {
            $identityReqStatus = 'completed';
            $identityDetailCode = 'identity_approved';
        } elseif (isset(self::PENDING_IDENTITY_STATUSES[$identityStatus])) {
            $identityReqStatus = 'pending_admin';
            $identityDetailCode = 'identity_pending_review';
            $identityActionHref = null; // Strictly null while awaiting admin review
        } elseif ($identityStatus === 'resubmission_required') {
            $identityReqStatus = 'missing';
            $identityDetailCode = 'identity_resubmission_required';
            $r = trim((string) ($input['identityResubmissionInstructions'] ?? ''));
            $identityReasonText = $r !== '' ? $r : null;
            $identityActionHref = '/workspace/profile?step=identity';
        } elseif ($identityStatus === 'rejected') {
            $identityReqStatus = 'missing';
            $identityDetailCode = 'identity_rejected';
            $r = trim((string) ($input['identityRejectionReason'] ?? ''));
            $identityReasonText = $r !== '' ? $r : null;
            $identityActionHref = '/workspace/profile?step=identity';
        } else {
            $identityReqStatus = 'missing';
            $identityDetailCode = 'identity_not_submitted';
            $identityActionHref = '/workspace/profile?step=identity';
        }

        // 6. Acceptance of current provider terms
        $acceptedAtRaw = trim((string) ($input['providerTermsAcceptedAt'] ?? ''));
        $acceptedAt = $acceptedAtRaw !== '' ? $acceptedAtRaw : null;
        $acceptedVersionRaw = trim((string) ($input['providerTermsVersion'] ?? ''));
        $acceptedVersion = $acceptedVersionRaw !== '' ? $acceptedVersionRaw : null;
        $isCurrentVersionAccepted = $hasProviderProfile && $acceptedAt !== null && $acceptedVersion === $currentTermsVersion;
        $termsDetailCode = $isCurrentVersionAccepted
            ? 'terms_accepted'
            : ($acceptedAt !== null ? 'terms_version_outdated' : 'terms_not_accepted');

        // 7. Eligible active payment method
        $activePaymentMethodsCount = max(0, (int) ($input['activePaymentMethodsCount'] ?? 0));
        $hasEligiblePaymentMethod = ! $requirePaymentMethod || $activePaymentMethodsCount >= 1;
        $paymentDetailCode = ! $requirePaymentMethod
            ? 'payment_method_optional'
            : ($hasEligiblePaymentMethod ? 'payment_method_active' : 'payment_method_required');

        // 8. Absence of active restrictions
        $serviceCreationRestricted = (bool) ($input['serviceCreationRestricted'] ?? false);
        $servicePublicationRestricted = (bool) ($input['servicePublicationRestricted'] ?? false);
        $hasNoRestriction = ! $serviceCreationRestricted && ! $servicePublicationRestricted;
        $restrictionDetailCode = $hasNoRestriction
            ? 'no_active_restriction'
            : ($serviceCreationRestricted && $servicePublicationRestricted
                ? 'service_creation_and_publication_restricted'
                : ($serviceCreationRestricted ? 'service_creation_restricted' : 'service_publication_restricted'));
        $restrictionReasonRaw = trim((string) ($input['serviceRestrictionReason'] ?? ''));
        $restrictionReason = (! $hasNoRestriction && $restrictionReasonRaw !== '') ? $restrictionReasonRaw : null;

        $profHref = (! $hasProviderProfile || ! $hasDisplayName || ! $hasLocation)
            ? '/workspace/profile?step=basic'
            : '/workspace/profile?step=expertise';

        $mandatoryRequirements = [
            [
                'key' => 'active_account',
                'status' => $isAccountActive ? 'completed' : 'blocked',
                'isMandatory' => true,
                'isBlockingCreate' => ! $isAccountActive,
                'isBlockingPublish' => ! $isAccountActive,
                'actionHref' => null,
                'detailCode' => $isAccountActive ? 'account_active' : 'account_suspended',
                'reasonText' => null,
            ],
            [
                'key' => 'personal_info',
                'status' => $hasPersonalInfo ? 'completed' : 'missing',
                'isMandatory' => true,
                'isBlockingCreate' => ! $hasPersonalInfo,
                'isBlockingPublish' => ! $hasPersonalInfo,
                'actionHref' => $hasPersonalInfo ? null : '/profile/edit',
                'detailCode' => $hasPersonalInfo ? 'personal_info_complete' : 'personal_info_incomplete',
                'reasonText' => null,
            ],
            [
                'key' => 'professional_info',
                'status' => $hasProfessionalInfo ? 'completed' : 'missing',
                'isMandatory' => true,
                'isBlockingCreate' => ! $hasProfessionalInfo,
                'isBlockingPublish' => ! $hasProfessionalInfo,
                'actionHref' => $hasProfessionalInfo ? null : $profHref,
                'detailCode' => $hasProfessionalInfo
                    ? 'professional_info_complete'
                    : ($hasProviderProfile ? 'professional_info_incomplete' : 'provider_profile_missing'),
                'reasonText' => null,
            ],
            [
                'key' => 'specialization_category',
                'status' => $hasValidSpecializationCategory ? 'completed' : 'missing',
                'isMandatory' => true,
                'isBlockingCreate' => ! $hasValidSpecializationCategory,
                'isBlockingPublish' => ! $hasValidSpecializationCategory,
                'actionHref' => $hasValidSpecializationCategory ? null : '/workspace/profile?step=expertise',
                'detailCode' => $specializationDetailCode,
                'reasonText' => null,
            ],
            [
                'key' => 'identity_verification',
                'status' => $identityReqStatus,
                'isMandatory' => true,
                'isBlockingCreate' => $identityReqStatus !== 'completed',
                'isBlockingPublish' => $identityReqStatus !== 'completed',
                'actionHref' => $identityActionHref,
                'detailCode' => $identityDetailCode,
                'reasonText' => $identityReasonText,
            ],
            [
                'key' => 'provider_terms',
                'status' => $isCurrentVersionAccepted ? 'completed' : 'missing',
                'isMandatory' => true,
                'isBlockingCreate' => ! $isCurrentVersionAccepted,
                'isBlockingPublish' => ! $isCurrentVersionAccepted,
                'actionHref' => $isCurrentVersionAccepted ? null : '/workspace/profile#provider-terms',
                'detailCode' => $termsDetailCode,
                'reasonText' => null,
            ],
            [
                'key' => 'payment_method',
                'status' => $hasEligiblePaymentMethod ? 'completed' : 'missing',
                'isMandatory' => true,
                'isBlockingCreate' => ! $hasEligiblePaymentMethod,
                'isBlockingPublish' => ! $hasEligiblePaymentMethod,
                'actionHref' => $hasEligiblePaymentMethod ? null : '/provider/payment-methods',
                'detailCode' => $paymentDetailCode,
                'reasonText' => null,
            ],
            [
                'key' => 'no_active_restriction',
                'status' => $hasNoRestriction ? 'completed' : 'blocked',
                'isMandatory' => true,
                'isBlockingCreate' => $serviceCreationRestricted,
                'isBlockingPublish' => $servicePublicationRestricted,
                'actionHref' => null,
                'detailCode' => $restrictionDetailCode,
                'reasonText' => $restrictionReason,
            ],
        ];

        $completedRequirements = [];
        $missingRequirements = [];
        $pendingAdminRequirements = [];
        $blockedRequirements = [];
        $blockingReasons = [];
        $authorizedNextActionRoutes = [];
        $canCreateService = true;
        $canPublishService = true;

        foreach ($mandatoryRequirements as $req) {
            if ($req['isBlockingCreate']) {
                $canCreateService = false;
            }
            if ($req['isBlockingPublish']) {
                $canPublishService = false;
            }

            if ($req['status'] === 'completed') {
                $completedRequirements[] = $req['key'];

                continue;
            }

            if ($req['status'] === 'missing') {
                $missingRequirements[] = $req['key'];
                if ($req['actionHref'] !== null) {
                    $authorizedNextActionRoutes[] = [
                        'requirementKey' => $req['key'],
                        'href' => $req['actionHref'],
                        'detailCode' => $req['detailCode'],
                    ];
                }
            } elseif ($req['status'] === 'pending_admin') {
                $pendingAdminRequirements[] = $req['key'];
            } else {
                $blockedRequirements[] = $req['key'];
            }

            if ($req['isBlockingCreate'] || $req['isBlockingPublish']) {
                $blocks = ($req['isBlockingCreate'] && $req['isBlockingPublish'])
                    ? 'both'
                    : ($req['isBlockingCreate'] ? 'create' : 'publish');
                $blockingReasons[] = [
                    'code' => $req['detailCode'],
                    'requirementKey' => $req['key'],
                    'blocks' => $blocks,
                    'status' => $req['status'],
                    'reasonText' => $req['reasonText'],
                ];
            }
        }

        $totalMandatoryCount = count($mandatoryRequirements);
        $completedMandatoryCount = count($completedRequirements);
        $completionPercentage = (int) round(($completedMandatoryCount / $totalMandatoryCount) * 100);
        $canAccessExistingOrders = $hasProviderProfile && $isAccountActive;

        if (! $isAccountActive) {
            $primaryNextAction = [
                'kind' => 'restricted',
                'requirementKey' => 'active_account',
                'href' => null,
                'detailCode' => 'account_suspended',
            ];
        } elseif ($authorizedNextActionRoutes !== []) {
            $first = $authorizedNextActionRoutes[0];
            $primaryNextAction = [
                'kind' => 'complete_requirement',
                'requirementKey' => $first['requirementKey'],
                'href' => $first['href'],
                'detailCode' => $first['detailCode'],
            ];
        } elseif ($pendingAdminRequirements !== []) {
            $firstPendingKey = $pendingAdminRequirements[0];
            $detail = 'identity_pending_review';
            foreach ($mandatoryRequirements as $r) {
                if ($r['key'] === $firstPendingKey) {
                    $detail = $r['detailCode'];
                    break;
                }
            }
            $primaryNextAction = [
                'kind' => 'await_admin_review',
                'requirementKey' => $firstPendingKey,
                'href' => null,
                'detailCode' => $detail,
            ];
        } elseif ($blockedRequirements !== []) {
            $firstBlockedKey = $blockedRequirements[0];
            $detail = $restrictionDetailCode;
            foreach ($mandatoryRequirements as $r) {
                if ($r['key'] === $firstBlockedKey) {
                    $detail = $r['detailCode'];
                    break;
                }
            }
            $primaryNextAction = [
                'kind' => 'restricted',
                'requirementKey' => $firstBlockedKey,
                'href' => null,
                'detailCode' => $detail,
            ];
        } else {
            $primaryNextAction = [
                'kind' => 'ready',
                'requirementKey' => null,
                'href' => '/provider/services/new',
                'detailCode' => null,
            ];
        }

        // Optional enhancements: strictly decoupled from mandatory % and gating
        $qualificationsCount = max(0, (int) ($input['qualificationsCount'] ?? 0));
        $portfolioCount = max(0, (int) ($input['portfolioCount'] ?? 0));
        $yearsOfExperience = max(0, (int) ($input['yearsOfExperience'] ?? 0));
        $hasExperience = $yearsOfExperience > 0
            || mb_strlen(trim((string) ($input['experienceSummary'] ?? '')), 'UTF-8') >= 10;

        $optionalEnhancements = [
            [
                'key' => 'qualifications',
                'completed' => $qualificationsCount > 0,
                'count' => $qualificationsCount,
                'actionHref' => '/workspace/profile?step=experience',
            ],
            [
                'key' => 'portfolio',
                'completed' => $portfolioCount > 0,
                'count' => $portfolioCount,
                'actionHref' => '/provider/portfolio',
            ],
            [
                'key' => 'experience',
                'completed' => $hasExperience,
                'count' => $yearsOfExperience,
                'actionHref' => '/workspace/profile?step=experience',
            ],
        ];

        $publishedServicesCount = max(0, (int) ($input['publishedServicesCount'] ?? 0));
        $draftServicesCount = max(0, (int) ($input['draftServicesCount'] ?? 0));
        $inactiveServicesCount = max(0, (int) ($input['inactiveServicesCount'] ?? 0));
        $hasLegacyPublishedServices = $publishedServicesCount > 0;
        $transitionState = ! $hasLegacyPublishedServices
            ? 'none'
            : ($canCreateService && $canPublishService ? 'compliant' : 'legacy_needs_compliance');

        return [
            'hasProviderProfile' => $hasProviderProfile,
            'providerId' => isset($input['providerId']) && is_string($input['providerId']) ? $input['providerId'] : null,
            'completionPercentage' => $completionPercentage,
            'completedMandatoryCount' => $completedMandatoryCount,
            'totalMandatoryCount' => $totalMandatoryCount,
            'mandatoryRequirements' => $mandatoryRequirements,
            'optionalEnhancements' => $optionalEnhancements,
            'completedRequirements' => $completedRequirements,
            'missingRequirements' => $missingRequirements,
            'pendingAdminRequirements' => $pendingAdminRequirements,
            'blockedRequirements' => $blockedRequirements,
            'blockingReasons' => $blockingReasons,
            'authorizedNextActionRoutes' => $authorizedNextActionRoutes,
            'primaryNextAction' => $primaryNextAction,
            'canCreateService' => $canCreateService,
            'canPublishService' => $canPublishService,
            'canAccessExistingOrders' => $canAccessExistingOrders,
            'identityStatus' => $identityStatus,
            'policy' => [
                'currentTermsVersion' => $currentTermsVersion,
                'requirePaymentMethod' => $requirePaymentMethod,
            ],
            'terms' => [
                'acceptedAt' => $acceptedAt,
                'acceptedVersion' => $acceptedVersion,
                'isCurrentVersionAccepted' => $isCurrentVersionAccepted,
            ],
            'restrictions' => [
                'serviceCreationRestricted' => $serviceCreationRestricted,
                'servicePublicationRestricted' => $servicePublicationRestricted,
                'reason' => $restrictionReason,
                'restrictedAt' => isset($input['serviceRestrictedAt']) && is_string($input['serviceRestrictedAt'])
                    ? $input['serviceRestrictedAt']
                    : null,
            ],
            'activePaymentMethodsCount' => $activePaymentMethodsCount,
            'legacy' => [
                'publishedServicesCount' => $publishedServicesCount,
                'draftServicesCount' => $draftServicesCount,
                'inactiveServicesCount' => $inactiveServicesCount,
                'hasLegacyPublishedServices' => $hasLegacyPublishedServices,
                'transitionState' => $transitionState,
            ],
        ];
    }

    /**
     * @return array{currentTermsVersion: string, requirePaymentMethod: bool}
     */
    private function resolveReadinessPolicy(ConnectionInterface $conn): array
    {
        try {
            $raw = $conn->scalar('SELECT public.get_provider_readiness_policy()');
            $decoded = is_string($raw) ? json_decode($raw, true) : null;
            if (is_array($decoded)) {
                $ver = trim((string) ($decoded['current_terms_version'] ?? ''));

                return [
                    'currentTermsVersion' => $ver !== '' ? $ver : self::CURRENT_TERMS_VERSION,
                    'requirePaymentMethod' => ($decoded['require_payment_method'] ?? true) !== false,
                ];
            }
        } catch (\Throwable) {
            // Safe default fallback
        }

        return [
            'currentTermsVersion' => self::CURRENT_TERMS_VERSION,
            'requirePaymentMethod' => true,
        ];
    }

    /**
     * @param  array<string, mixed>|null  $raw
     * @return array<string, mixed>
     */
    private function formatOwnIdentityStatus(?array $raw, object $provider): array
    {
        if ($raw !== null) {
            $sub = null;
            if (is_array($raw['submission'] ?? null)) {
                $s = $raw['submission'];
                $docs = [];
                if (is_array($s['documents'] ?? null)) {
                    foreach ($s['documents'] as $d) {
                        if (is_array($d)) {
                            $docs[] = [
                                'documentSide' => (string) ($d['document_side'] ?? ''),
                                'fileName' => (string) ($d['file_name'] ?? ''),
                                'mimeType' => (string) ($d['mime_type'] ?? ''),
                                'fileSizeBytes' => (int) ($d['file_size_bytes'] ?? 0),
                                'createdAt' => (string) ($d['created_at'] ?? ''),
                            ];
                        }
                    }
                }
                $sub = [
                    'id' => (string) ($s['id'] ?? ''),
                    'documentType' => (string) ($s['document_type'] ?? 'national_id'),
                    'submissionVersion' => (int) ($s['submission_version'] ?? 1),
                    'status' => (string) ($s['status'] ?? 'submitted'),
                    'submittedAt' => (string) ($s['submitted_at'] ?? ''),
                    'decisionAt' => isset($s['decision_at']) && is_string($s['decision_at']) ? $s['decision_at'] : null,
                    'rejectionReason' => isset($s['rejection_reason']) && is_string($s['rejection_reason']) ? $s['rejection_reason'] : null,
                    'resubmissionInstructions' => isset($s['resubmission_instructions']) && is_string($s['resubmission_instructions']) ? $s['resubmission_instructions'] : null,
                    'documentsPurged' => (bool) ($s['documents_purged'] ?? false),
                    'documents' => $docs,
                ];
            }

            return [
                'hasProviderProfile' => (bool) ($raw['has_provider_profile'] ?? true),
                'providerId' => isset($raw['provider_id']) && is_string($raw['provider_id']) ? $raw['provider_id'] : (string) $provider->id,
                'status' => (string) ($raw['status'] ?? 'not_submitted'),
                'verifiedAt' => isset($raw['verified_at']) && is_string($raw['verified_at']) ? $raw['verified_at'] : null,
                'totalVersions' => (int) ($raw['total_versions'] ?? 0),
                'canSubmit' => (bool) ($raw['can_submit'] ?? false),
                'submission' => $sub,
            ];
        }

        $status = (string) ($provider->identity_verification_status ?? 'not_submitted');

        return [
            'hasProviderProfile' => true,
            'providerId' => (string) $provider->id,
            'status' => $status,
            'verifiedAt' => $provider->identity_verified_at !== null ? (string) $provider->identity_verified_at : null,
            'totalVersions' => $status === 'not_submitted' ? 0 : 1,
            'canSubmit' => in_array($status, ['not_submitted', 'rejected', 'resubmission_required'], true),
            'submission' => null,
        ];
    }
}
