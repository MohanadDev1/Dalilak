<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * R07 User Trust Center, Append-Only Verified Violation Ledger, Progressive Restrictions,
 * Violation Appeals, Capability Enforcement & Provider Transaction Success Metrics
 * (`F-046`, `T-TRS-01`, `T-TRS-02`, `T-TRS-03`).
 *
 * Invariants:
 * - Only verified, approved violations affect active points (NEVER raw safety reports or disputes).
 * - Reversals append a new negative row linked to the original entry (`reverses_entry_id`) without
 *   deleting or mutating the original row, avoiding double-deduction and permanent negative credit.
 * - Restrictions are user-scoped across customer & provider modes (prevents mode-switching evasion).
 * - Even temporarily restricted/suspended users retain due-process access to `GET /api/v1/trust/me`
 *   and `POST /api/v1/trust/violations/{id}/appeal`.
 * - Provider transaction success rate returns `null` below minimum sample size (`10`) and
 *   deduplicates same-day repeated completions by the exact same `(customer, service)`.
 */
final class TrustEngineService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const VALID_CAPABILITIES = [
        'create_service_request',
        'accept_order',
        'create_service',
        'publish_service',
        'publish_provider_profile',
        'initiate_transaction',
        'send_message',
        'submit_review',
        'manage_portfolio',
        'use_provider_ai',
    ];

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * GET /api/v1/trust/me (`public.get_my_trust_center`).
     *
     * @return array<string, mixed>
     */
    public function getMyTrustCenter(string $actorId): array
    {
        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn): array {
                $raw = $conn->scalar('SELECT public.get_my_trust_center()');
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'LOAD_FAILED'];
                }

                return [
                    'ok' => true,
                    'status' => 200,
                    'trustCenter' => $decoded,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }
    }

    /**
     * POST /api/v1/trust/violations/{id}/appeal (`public.request_trust_violation_appeal`).
     *
     * @return array<string, mixed>
     */
    public function requestViolationAppeal(string $actorId, string $entryId, string $appealReason): array
    {
        if (! $this->isUuid($entryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanReason = trim($appealReason);
        $len = mb_strlen($cleanReason, 'UTF-8');
        if ($len < 15 || $len > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $entryId,
                $cleanReason,
            ): array {
                $conn->scalar(
                    'SELECT public.request_trust_violation_appeal(?::uuid, ?)',
                    [$entryId, $cleanReason],
                );

                $centerRaw = $conn->scalar('SELECT public.get_my_trust_center()');
                $center = is_string($centerRaw) ? json_decode($centerRaw, true) : null;

                return [
                    'ok' => true,
                    'status' => 200,
                    'entryId' => $entryId,
                    'appealStatus' => 'pending',
                    'trustCenter' => is_array($center) ? $center : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }
    }

    /**
     * Centralized fail-closed server-side trust capability evaluator (`T-TRS-03`).
     *
     * @return array{allowed: bool, reasonCode?: string, restrictionId?: ?string, restrictionType?: ?string, roleScope?: ?string, reasonVisible?: ?string, expiresAt?: ?string}
     */
    public function evaluateActorCapability(string $actorId, string $capability): array
    {
        $cleanCap = strtolower(trim($capability));
        if (! in_array($cleanCap, self::VALID_CAPABILITIES, true)) {
            return ['allowed' => false, 'reasonCode' => 'INVALID_CAPABILITY'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($cleanCap): array {
                return self::evaluateCapabilityOnConnection($conn, $cleanCap);
            });
        } catch (Throwable) {
            // Fail closed on runtime errors so restrictions can never be bypassed
            return [
                'allowed' => false,
                'reasonCode' => 'TRUST_CHECK_UNAVAILABLE',
            ];
        }
    }

    /**
     * Reusable in-transaction capability check for R04–R06 services running inside `ActorContext::runAs`.
     *
     * @return array{allowed: bool, reasonCode?: string, restrictionId?: ?string, restrictionType?: ?string, roleScope?: ?string, reasonVisible?: ?string, expiresAt?: ?string}
     */
    public static function evaluateCapabilityOnConnection(ConnectionInterface $conn, string $capability): array
    {
        $raw = $conn->scalar('SELECT app_private.evaluate_actor_trust_capability(?)', [strtolower(trim($capability))]);
        $decoded = is_string($raw) ? json_decode($raw, true) : null;
        if (! is_array($decoded)) {
            return [
                'allowed' => false,
                'reasonCode' => 'TRUST_CHECK_UNAVAILABLE',
            ];
        }

        if (($decoded['allowed'] ?? true) === false) {
            return [
                'allowed' => false,
                'reasonCode' => isset($decoded['reason_code']) && is_string($decoded['reason_code'])
                    ? $decoded['reason_code']
                    : 'TRUST_RESTRICTION_ACTIVE',
                'restrictionId' => isset($decoded['restriction_id']) && is_string($decoded['restriction_id'])
                    ? $decoded['restriction_id']
                    : null,
                'restrictionType' => isset($decoded['restriction_type']) && is_string($decoded['restriction_type'])
                    ? $decoded['restriction_type']
                    : null,
                'roleScope' => isset($decoded['role_scope']) && is_string($decoded['role_scope'])
                    ? $decoded['role_scope']
                    : null,
                'reasonVisible' => isset($decoded['reason_visible']) && is_string($decoded['reason_visible'])
                    ? $decoded['reason_visible']
                    : null,
                'expiresAt' => isset($decoded['expires_at']) && is_string($decoded['expires_at'])
                    ? $decoded['expires_at']
                    : null,
            ];
        }

        return ['allowed' => true];
    }

    /**
     * Public provider transaction success metrics (`dalilak_reader`, `T-TRS-01`).
     *
     * @param  array<int, string>  $providerIds
     * @return array<string, array<string, mixed>>
     */
    public function getPublicProviderMetrics(array $providerIds): array
    {
        $valid = [];
        foreach ($providerIds as $id) {
            if (is_string($id) && $this->isUuid($id)) {
                $valid[strtolower(trim($id))] = true;
                if (count($valid) >= 100) {
                    break;
                }
            }
        }
        $ids = array_keys($valid);
        if ($ids === []) {
            return [];
        }

        $pgArray = '{'.implode(',', $ids).'}';
        $rows = DB::connection('pgsql')->select(
            'SELECT provider_id, successful_count, provider_failure_count, eligible_finalized_count,
                    success_rate_percent, min_sample_size, has_sufficient_sample,
                    calculation_period, identity_verification_status
             FROM public.get_public_provider_trust_metrics(?::uuid[])',
            [$pgArray],
        );

        $map = [];
        foreach ($rows as $r) {
            $map[(string) $r->provider_id] = [
                'providerId' => (string) $r->provider_id,
                'successfulCount' => (int) $r->successful_count,
                'providerFailureCount' => (int) $r->provider_failure_count,
                'eligibleFinalizedCount' => (int) $r->eligible_finalized_count,
                'successRatePercent' => $r->success_rate_percent !== null ? (float) $r->success_rate_percent : null,
                'minSampleSize' => (int) $r->min_sample_size,
                'hasSufficientSample' => (bool) $r->has_sufficient_sample,
                'calculationPeriod' => (string) $r->calculation_period,
                'identityVerificationStatus' => (string) $r->identity_verification_status,
            ];
        }

        return $map;
    }

    // -------------------------------------------------------------------------
    // Administrative Verified Violation & Enforcement Hooks (R07 domain hooks; wired to Admin UI in R08)
    // -------------------------------------------------------------------------

    /**
     * Records a verified violation entry (`trust:manage`, dual-control `pending_approval` when severe).
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function adminRecordViolation(string $adminId, array $input): array
    {
        $subjectUserId = trim((string) ($input['subjectUserId'] ?? $input['subject_user_id'] ?? ''));
        if (! $this->isUuid($subjectUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $relatedDisputeId = $this->cleanOptionalUuid($input['relatedDisputeId'] ?? $input['related_dispute_id'] ?? null);
        $relatedReportId = $this->cleanOptionalUuid($input['relatedSafetyReportId'] ?? $input['related_safety_report_id'] ?? null);
        $relatedRequestId = $this->cleanOptionalUuid($input['relatedRequestId'] ?? $input['related_request_id'] ?? null);
        if ($relatedDisputeId === false || $relatedReportId === false || $relatedRequestId === false) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $subjectUserId,
                $input,
                $relatedDisputeId,
                $relatedReportId,
                $relatedRequestId,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_record_trust_violation(?::uuid, ?, ?, ?, ?, ?, ?::uuid, ?::uuid, ?::uuid, ?)',
                    [
                        $subjectUserId,
                        strtolower(trim((string) ($input['roleContext'] ?? $input['role_context'] ?? 'both'))),
                        strtolower(trim((string) ($input['violationCategory'] ?? $input['violation_category'] ?? ''))),
                        trim((string) ($input['evidenceReference'] ?? $input['evidence_reference'] ?? '')),
                        trim((string) ($input['findingsSummary'] ?? $input['findings_summary'] ?? '')),
                        trim((string) ($input['participantVisibleReason'] ?? $input['participant_visible_reason'] ?? '')),
                        $relatedDisputeId,
                        $relatedReportId,
                        $relatedRequestId,
                        isset($input['incidentKey']) && is_string($input['incidentKey']) && trim($input['incidentKey']) !== ''
                            ? trim($input['incidentKey'])
                            : (isset($input['incident_key']) && is_string($input['incident_key']) && trim($input['incident_key']) !== ''
                                ? trim($input['incident_key'])
                                : null),
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 201,
                    'violation' => is_array($decoded) ? $decoded : [],
                    '_notifyUserId' => is_array($decoded) && ($decoded['approval_status'] ?? null) === 'approved'
                        ? $subjectUserId
                        : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if ($result['ok'] && is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Approves or rejects a pending severe trust violation (`trust:approve` + dual-control).
     *
     * @return array<string, mixed>
     */
    public function adminApproveViolation(
        string $adminId,
        string $entryId,
        string $decision,
        string $reason,
    ): array {
        if (! $this->isUuid($entryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $entryId,
                $decision,
                $reason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_approve_trust_violation(?::uuid, ?, ?)',
                    [$entryId, strtolower(trim($decision)), trim($reason)],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                $subjectId = $conn->scalar(
                    'SELECT subject_user_id FROM public.trust_violation_ledger WHERE id = ?::uuid',
                    [$entryId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'approval' => is_array($decoded) ? $decoded : [],
                    '_notifyUserId' => is_string($subjectId) && strtolower(trim($decision)) === 'approved'
                        ? $subjectId
                        : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if ($result['ok'] && is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Appends an immutable reversal entry for an approved violation (`trust:approve`).
     *
     * @return array<string, mixed>
     */
    public function adminReverseViolation(
        string $adminId,
        string $entryId,
        string $reversalReason,
    ): array {
        if (! $this->isUuid($entryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $entryId,
                $reversalReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_reverse_trust_violation(?::uuid, ?)',
                    [$entryId, trim($reversalReason)],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                $subjectId = $conn->scalar(
                    'SELECT subject_user_id FROM public.trust_violation_ledger WHERE id = ?::uuid',
                    [$entryId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'reversal' => is_array($decoded) ? $decoded : [],
                    '_notifyUserId' => is_string($subjectId) ? $subjectId : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if ($result['ok'] && is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Decides a user's pending trust violation appeal (`trust:approve` + independent reviewer guard).
     *
     * @return array<string, mixed>
     */
    public function adminDecideViolationAppeal(
        string $adminId,
        string $entryId,
        string $appealDecision,
        string $decisionNote,
    ): array {
        if (! $this->isUuid($entryId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $entryId,
                $appealDecision,
                $decisionNote,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_decide_trust_appeal(?::uuid, ?, ?)',
                    [$entryId, strtolower(trim($appealDecision)), trim($decisionNote)],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                $subjectId = $conn->scalar(
                    'SELECT subject_user_id FROM public.trust_violation_ledger WHERE id = ?::uuid',
                    [$entryId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'appealDecision' => is_array($decoded) ? $decoded : [],
                    '_notifyUserId' => is_string($subjectId) ? $subjectId : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }

        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_notifyUserId']);
        if ($result['ok'] && is_string($notifyUserId)) {
            $this->realtime->notifyRecipientAfterCommit($notifyUserId);
        }

        return $result;
    }

    /**
     * Issues a manual permanent `elevated_review_hold` (`super_admin` exclusive; NEVER auto-expired).
     *
     * @return array<string, mixed>
     */
    public function adminIssuePermanentRestriction(
        string $adminId,
        string $targetUserId,
        string $reasonVisible,
        string $internalReason,
    ): array {
        if (! $this->isUuid($targetUserId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $targetUserId,
                $reasonVisible,
                $internalReason,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_issue_permanent_trust_restriction(?::uuid, ?, ?)',
                    [$targetUserId, trim($reasonVisible), trim($internalReason)],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                return [
                    'ok' => true,
                    'status' => 200,
                    'restriction' => is_array($decoded) ? $decoded : [],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTrustException($e);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function mapTrustException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'UNAUTHORIZED')) {
            return ['ok' => false, 'status' => 401, 'errorCode' => 'UNAUTHORIZED'];
        }
        if (str_contains($msg, 'CONFLICT_OF_INTEREST')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'CONFLICT_OF_INTEREST'];
        }
        if (str_contains($msg, 'ESCALATION_FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'ESCALATION_FORBIDDEN'];
        }
        if (str_contains($msg, 'DUAL_CONTROL_REQUIRED')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'DUAL_CONTROL_REQUIRED'];
        }
        if (str_contains($msg, 'APPEAL_REQUIRES_DIFFERENT_REVIEWER')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'APPEAL_REQUIRES_DIFFERENT_REVIEWER'];
        }
        if (str_contains($msg, 'UNRESOLVED_CASE_FORBIDDEN')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'UNRESOLVED_CASE_FORBIDDEN'];
        }
        if (str_contains($msg, 'FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'APPEAL_WINDOW_EXPIRED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'APPEAL_WINDOW_EXPIRED'];
        }
        if (str_contains($msg, 'APPEAL_ALREADY_SUBMITTED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'APPEAL_ALREADY_SUBMITTED'];
        }
        if (str_contains($msg, 'ALREADY_DECIDED') || str_contains($msg, 'NO_PENDING_APPEAL')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ALREADY_DECIDED'];
        }
        if (str_contains($msg, 'uq_trust_ledger_incident_dedup') || str_contains($msg, 'uq_trust_ledger_one_reversal_per_entry') || str_contains($msg, '23505')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_LEDGER_ENTRY'];
        }
        if (str_contains($msg, 'VALIDATION_ERROR')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'ACTION_FAILED'];
    }

    private function cleanOptionalUuid(mixed $val): string|null|false
    {
        if ($val === null || $val === '') {
            return null;
        }
        if (! is_string($val)) {
            return false;
        }
        $trimmed = trim($val);
        if ($trimmed === '') {
            return null;
        }

        return $this->isUuid($trimmed) ? $trimmed : false;
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
