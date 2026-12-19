<?php

namespace App\Http\Controllers;

use App\Services\ProviderProfileService;
use App\Services\RequestDeliveryService;
use App\Services\RequestDisputeService;
use App\Services\RequestPaymentService;
use App\Support\ProviderStorageManager;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\Response;

/**
 * Symlink-free validated public media streaming (`portfolio`, `service-images`)
 * and short-lived HMAC signed private qualification document streaming (`provider-documents`).
 */
final class PublicStorageController
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const IMAGE_FILE_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/i';

    public function __construct(
        private readonly ProviderProfileService $profiles,
        private readonly RequestPaymentService $payments,
        private readonly RequestDeliveryService $deliveries,
        private readonly RequestDisputeService $disputes,
    ) {}

    /**
     * GET /storage/portfolio/{userId}/{filename}
     */
    public function servePortfolio(string $userId, string $filename): BinaryFileResponse
    {
        return $this->servePublicImage(ProviderStorageManager::BUCKET_PORTFOLIO, $userId, $filename);
    }

    /**
     * GET /storage/service-images/{userId}/{filename}
     */
    public function serveServiceImage(string $userId, string $filename): BinaryFileResponse
    {
        return $this->servePublicImage(ProviderStorageManager::BUCKET_SERVICE_IMAGES, $userId, $filename);
    }

    /**
     * GET /api/v1/storage/provider-documents/{qualificationId}?actor=<uuid>&expires=<ts>&signature=<hmac>
     *
     * Verifies HMAC temporary signature (300s TTL), re-checks actor ownership or
     * `providers:read` permission inside RLS, and streams private bytes with strict
     * `no-store` and `CSP: default-src 'none'; sandbox` (`T-PRV-05`, `T-SEC-14`).
     */
    public function serveSignedQualificationDocument(Request $request, string $qualificationId): Response
    {
        if (! $request->hasValidSignature()) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_OR_EXPIRED_SIGNATURE',
                    'message' => 'Signed document URL is invalid or expired.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], 403)->header('Cache-Control', 'no-store, max-age=0');
        }

        $actorId = trim((string) $request->query('actor', ''));
        $result = $this->profiles->readSignedQualificationDocument($actorId, $qualificationId);

        if (! $result['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => ((int) ($result['status'] ?? 403)) === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
                    'message' => 'Qualification supporting document is unavailable.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) ($result['status'] ?? 403))->header('Cache-Control', 'no-store, max-age=0');
        }

        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string) $result['fileName']) ?: 'qualification-document';

        return response((string) $result['bytes'], 200, [
            'Content-Type' => (string) $result['mimeType'],
            'Content-Length' => (string) strlen((string) $result['bytes']),
            'Content-Disposition' => 'inline; filename="'.$safeName.'"',
            'Cache-Control' => 'private, no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ]);
    }

    /**
     * GET /api/v1/storage/payment-receipts/{receiptId}?actor=<uuid>&expires=<ts>&signature=<hmac>
     *
     * Verifies HMAC temporary signature (300s TTL), re-checks participant or `payments:read`
     * admin authorization inside RLS, and streams private receipt bytes with strict
     * `no-store`, `CSP: default-src 'none'; sandbox`, and `CORP: same-origin` (`F-034`, `T-PAY-02`).
     */
    public function serveSignedPaymentReceipt(Request $request, string $receiptId): Response
    {
        if (! $request->hasValidSignature()) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_OR_EXPIRED_SIGNATURE',
                    'message' => 'Signed payment receipt URL is invalid or expired.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], 403)->header('Cache-Control', 'no-store, max-age=0');
        }

        $actorId = trim((string) $request->query('actor', ''));
        $result = $this->payments->readSignedReceipt($actorId, $receiptId);

        if (! $result['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => ((int) ($result['status'] ?? 403)) === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
                    'message' => 'Payment receipt file is unavailable.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) ($result['status'] ?? 403))->header('Cache-Control', 'no-store, max-age=0');
        }

        $mimeType = (string) $result['mimeType'];
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string) $result['fileName']) ?: 'receipt';
        $disposition = $mimeType === 'application/pdf' ? 'attachment' : 'inline';

        return response((string) $result['bytes'], 200, [
            'Content-Type' => $mimeType,
            'Content-Length' => (string) strlen((string) $result['bytes']),
            'Content-Disposition' => $disposition.'; filename="'.$safeName.'"',
            'Cache-Control' => 'private, no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ]);
    }

    /**
     * GET /api/v1/storage/request-deliveries/{fileId}?actor=<uuid>&expires=<ts>&signature=<hmac>
     *
     * Verifies HMAC temporary signature (300s TTL), re-checks participant or `requests:read` /
     * `payments:read` admin authorization inside RLS, and streams private delivery file bytes
     * with strict `no-store`, `CSP: default-src 'none'; sandbox`, and `CORP: same-origin` (`F-037`).
     */
    public function serveSignedDeliveryFile(Request $request, string $fileId): Response
    {
        if (! $request->hasValidSignature()) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_OR_EXPIRED_SIGNATURE',
                    'message' => 'Signed delivery file URL is invalid or expired.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], 403)->header('Cache-Control', 'no-store, max-age=0');
        }

        $actorId = trim((string) $request->query('actor', ''));
        $result = $this->deliveries->readSignedDeliveryFile($actorId, $fileId);

        if (! $result['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => ((int) ($result['status'] ?? 403)) === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
                    'message' => 'Delivery file is unavailable.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) ($result['status'] ?? 403))->header('Cache-Control', 'no-store, max-age=0');
        }

        $mimeType = (string) $result['mimeType'];
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string) $result['fileName']) ?: 'delivery-file';
        $disposition = (bool) ($result['forceDownload'] ?? true) ? 'attachment' : 'inline';

        return response((string) $result['bytes'], 200, [
            'Content-Type' => $mimeType,
            'Content-Length' => (string) strlen((string) $result['bytes']),
            'Content-Disposition' => $disposition.'; filename="'.$safeName.'"',
            'Cache-Control' => 'private, no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ]);
    }

    /**
     * GET /api/v1/storage/dispute-evidence/{evidenceId}?actor=<uuid>&expires=<ts>&signature=<hmac>
     *
     * Verifies HMAC temporary signature (60s TTL), re-checks participant or `disputes:read` admin
     * authorization inside RLS, and forces safe attachment download with `no-store`,
     * `CSP: default-src 'none'; sandbox`, and `CORP: same-origin` (`F-044`, `T-SEC-22`).
     */
    public function serveSignedDisputeEvidence(Request $request, string $evidenceId): Response
    {
        if (! $request->hasValidSignature()) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_OR_EXPIRED_SIGNATURE',
                    'message' => 'Signed dispute evidence URL is invalid or expired.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], 403)->header('Cache-Control', 'no-store, max-age=0');
        }

        $actorId = trim((string) $request->query('actor', ''));
        $result = $this->disputes->readSignedEvidenceFile($actorId, $evidenceId);

        if (! $result['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => ((int) ($result['status'] ?? 403)) === 404 ? 'NOT_FOUND' : 'FORBIDDEN',
                    'message' => 'Dispute evidence file is unavailable.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) ($result['status'] ?? 403))->header('Cache-Control', 'no-store, max-age=0');
        }

        $mimeType = (string) $result['mimeType'];
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', (string) $result['fileName']) ?: 'dispute-evidence';

        return response((string) $result['bytes'], 200, [
            'Content-Type' => $mimeType,
            'Content-Length' => (string) strlen((string) $result['bytes']),
            'Content-Disposition' => 'attachment; filename="'.$safeName.'"',
            'Cache-Control' => 'private, no-store, no-cache, must-revalidate, max-age=0',
            'Pragma' => 'no-cache',
            'Expires' => '0',
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Content-Security-Policy' => "default-src 'none'; sandbox",
        ]);
    }

    private function servePublicImage(string $bucket, string $userId, string $filename): BinaryFileResponse
    {
        if (preg_match(self::UUID_REGEX, $userId) !== 1 || preg_match(self::IMAGE_FILE_REGEX, $filename) !== 1) {
            abort(404);
        }

        $relativePath = "{$bucket}/{$userId}/{$filename}";
        $disk = Storage::disk('public');
        if (! $disk->exists($relativePath)) {
            abort(404);
        }

        $ext = strtolower(pathinfo($filename, PATHINFO_EXTENSION));
        $mime = match ($ext) {
            'png' => 'image/png',
            'webp' => 'image/webp',
            default => 'image/jpeg',
        };

        return response()->file($disk->path($relativePath), [
            'Content-Type' => $mime,
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'public, max-age=31536000, immutable',
        ]);
    }
}
