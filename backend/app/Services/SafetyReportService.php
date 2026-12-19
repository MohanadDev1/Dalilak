<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R07 Confidential General Safety Reports Service (`F-045`, `T-SAF-01`).
 *
 * Strictly separate from financial order disputes (`RequestDisputeService`).
 * Critical Invariants:
 * - Submitting a safety report NEVER modifies `profiles.account_status`, `services.is_active`,
 *   `provider_profiles.is_published`, or trust violation points (zero auto-penalties!).
 * - Prevents self-reporting (`SELF_REPORT_FORBIDDEN`), duplicate open reports (`DUPLICATE_OPEN_REPORT`),
 *   and 24-hour abuse floods (`RATE_LIMIT_EXCEEDED`).
 * - Administrative triage strictly requires explicit opt-in `reports:manage` permission.
 */
final class SafetyReportService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const VALID_TARGET_TYPES = [
        'provider_profile',
        'service',
        'user',
        'platform_safety',
    ];

    private const VALID_CATEGORIES = [
        'fraud_or_impersonation',
        'harassment',
        'misleading_service',
        'prohibited_conduct',
        'spam_or_abuse',
        'other',
    ];

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * POST /api/v1/safety-reports (`submit_safety_report` RPC).
     *
     * @return array<string, mixed>
     */
    public function submitReport(
        string $actorId,
        string $targetType,
        ?string $targetId,
        string $category,
        string $description,
    ): array {
        $cleanType = strtolower(trim($targetType));
        $cleanCategory = strtolower(trim($category));
        $cleanDesc = trim($description);
        $cleanTargetId = is_string($targetId) && trim($targetId) !== '' ? trim($targetId) : null;

        if (! in_array($cleanType, self::VALID_TARGET_TYPES, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if (! in_array($cleanCategory, self::VALID_CATEGORIES, true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $descLen = mb_strlen($cleanDesc, 'UTF-8');
        if ($descLen < 15 || $descLen > 2000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        if ($cleanType !== 'platform_safety') {
            if ($cleanTargetId === null || ! $this->isUuid($cleanTargetId)) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
            }
        } elseif ($cleanTargetId !== null && ! $this->isUuid($cleanTargetId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use (
                $cleanType,
                $cleanTargetId,
                $cleanCategory,
                $cleanDesc,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.submit_safety_report(?, ?::uuid, ?, ?)',
                    [$cleanType, $cleanTargetId, $cleanCategory, $cleanDesc],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : null;
                if (! is_array($decoded) || ! isset($decoded['report_id'])) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SAVE_FAILED'];
                }

                return [
                    'ok' => true,
                    'status' => 201,
                    'reportId' => (string) $decoded['report_id'],
                    'caseNumber' => (string) ($decoded['case_number'] ?? ''),
                    'reportStatus' => (string) ($decoded['status'] ?? 'submitted'),
                ];
            });
        } catch (Throwable $e) {
            return $this->mapSafetyReportException($e);
        }
    }

    /**
     * Administrative safety report triage/resolution hook (`reports:manage` RBAC).
     *
     * @return array<string, mixed>
     */
    public function adminManageReport(
        string $adminId,
        string $reportId,
        string $status,
        ?string $resolutionAction = null,
        ?string $findingsSummary = null,
        ?string $participantVisibleReason = null,
        ?string $internalNote = null,
    ): array {
        if (! $this->isUuid($reportId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($adminId, static function (ConnectionInterface $conn) use (
                $reportId,
                $status,
                $resolutionAction,
                $findingsSummary,
                $participantVisibleReason,
                $internalNote,
            ): array {
                $raw = $conn->scalar(
                    'SELECT public.admin_manage_safety_report(?::uuid, ?, ?, ?, ?, ?)',
                    [
                        $reportId,
                        strtolower(trim($status)),
                        $resolutionAction !== null && trim($resolutionAction) !== '' ? strtolower(trim($resolutionAction)) : null,
                        $findingsSummary !== null && trim($findingsSummary) !== '' ? trim($findingsSummary) : null,
                        $participantVisibleReason !== null && trim($participantVisibleReason) !== '' ? trim($participantVisibleReason) : null,
                        $internalNote !== null && trim($internalNote) !== '' ? trim($internalNote) : null,
                    ],
                );
                $decoded = is_string($raw) ? json_decode($raw, true) : [];

                $reporterId = $conn->scalar(
                    'SELECT reporter_id FROM public.safety_reports WHERE id = ?::uuid',
                    [$reportId],
                );

                return [
                    'ok' => true,
                    'status' => 200,
                    'report' => is_array($decoded) ? $decoded : [],
                    '_reporterId' => is_string($reporterId) ? $reporterId : null,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapSafetyReportException($e);
        }

        $reporterId = $result['_reporterId'] ?? null;
        unset($result['_reporterId']);

        if ($result['ok'] && is_string($reporterId) && in_array(strtolower(trim($status)), ['resolved', 'dismissed'], true)) {
            $this->realtime->notifyRecipientAfterCommit($reporterId);
        }

        return $result;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapSafetyReportException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'UNAUTHORIZED')) {
            return ['ok' => false, 'status' => 401, 'errorCode' => 'UNAUTHORIZED'];
        }
        if (str_contains($msg, 'SELF_REPORT_FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_REPORT_FORBIDDEN'];
        }
        if (str_contains($msg, 'FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }
        if (str_contains($msg, 'DUPLICATE_OPEN_REPORT')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'DUPLICATE_OPEN_REPORT'];
        }
        if (str_contains($msg, 'RATE_LIMIT_EXCEEDED')) {
            return ['ok' => false, 'status' => 429, 'errorCode' => 'RATE_LIMIT_EXCEEDED'];
        }
        if (str_contains($msg, 'VALIDATION_ERROR') || str_contains($msg, 'REASON_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SAVE_FAILED'];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
