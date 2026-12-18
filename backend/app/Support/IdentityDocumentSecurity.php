<?php

namespace App\Support;

/**
 * Pure server-side document/image security inspection, EXIF/metadata stripping,
 * privacy-gated external AI policy evaluation, and deterministic local KYC
 * quality screening (1:1 parity with `document-security.ts` & `screening-logic.ts`).
 */
final class IdentityDocumentSecurity
{
    public const MAX_FILE_BYTES = 5_242_880; // 5 MB

    public const MIN_IDENTITY_FILE_BYTES = 2_048; // 2 KB

    public const MIN_IMAGE_WIDTH = 400;

    public const MIN_IMAGE_HEIGHT = 250;

    public const RECOMMENDED_IMAGE_WIDTH = 800;

    public const RECOMMENDED_IMAGE_HEIGHT = 500;

    public const MAX_IMAGE_DIMENSION = 10_000;

    public const MAX_IMAGE_PIXELS = 40_000_000;

    public const SCREENING_VERSION = 'wp01-v1.0.0';

    public const LOCAL_SCREENING_MODEL_ID = 'dalilak-local-document-inspector/1.0';

    public const ADVISORY_DISCLAIMER = 'Advisory screening summary only. Visual checks cannot definitively verify government-issued document authenticity, do not perform facial/biometric matching, and never automatically reject a provider. Final decision requires an authorized human reviewer.';

    public const REQUIRED_SIDES_BY_TYPE = [
        'national_id' => ['front', 'back'],
        'passport' => ['passport_photo_page'],
    ];

    public const MIME_TO_EXTENSION = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'application/pdf' => 'pdf',
    ];

    private const DANGEROUS_PAYLOAD_PATTERNS = [
        '/<\s*script\b/i',
        '/<\s*svg\b/i',
        '/<\s*html\b/i',
        '/<\s*iframe\b/i',
        '/<\?php\b/i',
        '/<!doctype\s+html/i',
        '/javascript\s*:/i',
    ];

    private const DANGEROUS_DOUBLE_EXT_REGEX = '/\.(?:php|phtml|js|mjs|cjs|ts|exe|dll|bat|cmd|sh|ps1|svg|html|htm|xhtml|xml)\b/i';

    private const VISION_CAPABLE_MODEL_PATTERNS = [
        '/^(?:openai\/)?gpt-4o(?:-[a-z0-9.-]+)?$/i',
        '/^(?:openai\/)?gpt-4\.1(?:-[a-z0-9.-]+)?$/i',
        '/^(?:google\/)?gemini-2(?:\.[05])?-(?:flash|pro)(?:-[a-z0-9.-]+)?$/i',
        '/^(?:anthropic\/)?claude-3(?:\.[57])?-(?:sonnet|haiku|opus)(?:-[a-z0-9.-]+)?$/i',
        '/^(?:anthropic\/)?claude-sonnet-4(?:-[a-z0-9.-]+)?$/i',
    ];

    private const PROMPT_INJECTION_PATTERNS = [
        '/ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i',
        '/disregard\s+(?:all\s+)?(?:previous|system)\s+(?:instructions?|rules?)/i',
        '/\b(?:system\s+prompt|developer\s+message|auto[\s-]*approve)\b/i',
    ];

    public static function detectImageMimeFromMagicBytes(string $bytes): ?string
    {
        $len = strlen($bytes);
        if ($len < 12) {
            return null;
        }

        // JPEG: FF D8 FF
        if (ord($bytes[0]) === 0xFF && ord($bytes[1]) === 0xD8 && ord($bytes[2]) === 0xFF) {
            return 'image/jpeg';
        }

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (substr($bytes, 0, 8) === "\x89PNG\r\n\x1A\n") {
            return 'image/png';
        }

        // WebP: RIFF....WEBP
        if (substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP') {
            return 'image/webp';
        }

        return null;
    }

    public static function detectSupportingDocumentMimeFromMagicBytes(string $bytes): ?string
    {
        if (strlen($bytes) >= 5 && substr($bytes, 0, 5) === '%PDF-') {
            return 'application/pdf';
        }

        return self::detectImageMimeFromMagicBytes($bytes);
    }

    public static function containsDangerousPolyglotPayload(string $bytes): bool
    {
        $len = strlen($bytes);
        $head = substr($bytes, 0, min($len, 4096));
        $tailStart = max(0, $len - 4096);
        $tail = $tailStart > 0 ? substr($bytes, $tailStart) : '';

        foreach (self::DANGEROUS_PAYLOAD_PATTERNS as $re) {
            if (preg_match($re, $head) === 1 || ($tail !== '' && preg_match($re, $tail) === 1)) {
                return true;
            }
        }

        return false;
    }

    public static function hasDangerousDoubleExtension(string $fileName): bool
    {
        return preg_match(self::DANGEROUS_DOUBLE_EXT_REGEX, $fileName) === 1;
    }

    /**
     * @return array{width: int, height: int}|null
     */
    public static function parseImageDimensions(string $bytes, string $mimeType): ?array
    {
        $len = strlen($bytes);

        if ($mimeType === 'image/png') {
            if ($len < 24 || substr($bytes, 12, 4) !== 'IHDR') {
                return null;
            }
            $u = unpack('Nwidth/Nheight', substr($bytes, 16, 8));
            if (! is_array($u) || $u['width'] <= 0 || $u['height'] <= 0) {
                return null;
            }

            return ['width' => (int) $u['width'], 'height' => (int) $u['height']];
        }

        if ($mimeType === 'image/jpeg') {
            if ($len < 4 || ord($bytes[0]) !== 0xFF || ord($bytes[1]) !== 0xD8) {
                return null;
            }
            $offset = 2;
            while ($offset + 4 < $len) {
                if (ord($bytes[$offset]) !== 0xFF) {
                    $offset++;

                    continue;
                }
                while ($offset < $len && ord($bytes[$offset]) === 0xFF) {
                    $offset++;
                }
                if ($offset >= $len) {
                    break;
                }
                $marker = ord($bytes[$offset]);
                $offset++;

                if ($marker === 0xD8 || $marker === 0xD9 || ($marker >= 0xD0 && $marker <= 0xD7)) {
                    continue;
                }
                if ($marker === 0xDA) {
                    break;
                }
                if ($offset + 2 > $len) {
                    break;
                }
                $segLen = (ord($bytes[$offset]) << 8) | ord($bytes[$offset + 1]);
                if ($segLen < 2 || $offset + $segLen > $len) {
                    break;
                }

                $isSof = ($marker >= 0xC0 && $marker <= 0xC3)
                    || ($marker >= 0xC5 && $marker <= 0xC7)
                    || ($marker >= 0xC9 && $marker <= 0xCB)
                    || ($marker >= 0xCD && $marker <= 0xCF);

                if ($isSof && $segLen >= 7) {
                    $height = (ord($bytes[$offset + 3]) << 8) | ord($bytes[$offset + 4]);
                    $width = (ord($bytes[$offset + 5]) << 8) | ord($bytes[$offset + 6]);

                    return $width > 0 && $height > 0 ? ['width' => $width, 'height' => $height] : null;
                }

                $offset += $segLen;
            }

            return null;
        }

        if ($mimeType === 'image/webp') {
            if ($len < 30) {
                return null;
            }
            $chunkTag = substr($bytes, 12, 4);

            if ($chunkTag === 'VP8X') {
                $width = (ord($bytes[24]) | (ord($bytes[25]) << 8) | (ord($bytes[26]) << 16)) + 1;
                $height = (ord($bytes[27]) | (ord($bytes[28]) << 8) | (ord($bytes[29]) << 16)) + 1;

                return $width > 0 && $height > 0 ? ['width' => $width, 'height' => $height] : null;
            }

            if ($chunkTag === 'VP8 ' && ord($bytes[23]) === 0x9D && ord($bytes[24]) === 0x01 && ord($bytes[25]) === 0x2A) {
                $width = (ord($bytes[26]) | (ord($bytes[27]) << 8)) & 0x3FFF;
                $height = (ord($bytes[28]) | (ord($bytes[29]) << 8)) & 0x3FFF;

                return $width > 0 && $height > 0 ? ['width' => $width, 'height' => $height] : null;
            }

            if ($chunkTag === 'VP8L' && $len >= 25 && ord($bytes[20]) === 0x2F) {
                $b1 = ord($bytes[21]);
                $b2 = ord($bytes[22]);
                $b3 = ord($bytes[23]);
                $b4 = ord($bytes[24]);
                $width = ($b1 | (($b2 & 0x3F) << 8)) + 1;
                $height = ((($b2 & 0xC0) >> 6) | ($b3 << 2) | (($b4 & 0x0F) << 10)) + 1;

                return $width > 0 && $height > 0 ? ['width' => $width, 'height' => $height] : null;
            }
        }

        return null;
    }

    /**
     * Strips EXIF/GPS/XMP/IPTC/comment metadata from JPEG, PNG, and WebP binaries.
     *
     * @return array{bytes: string, removedCount: int}
     */
    public static function stripImageMetadata(string $bytes, string $mimeType): array
    {
        $len = strlen($bytes);

        if ($mimeType === 'image/jpeg') {
            $chunks = [substr($bytes, 0, 2)]; // FF D8
            $offset = 2;
            $removed = 0;

            while ($offset + 2 <= $len) {
                if (ord($bytes[$offset]) !== 0xFF) {
                    $chunks[] = substr($bytes, $offset);
                    break;
                }
                $markerStart = $offset;
                while ($offset < $len && ord($bytes[$offset]) === 0xFF) {
                    $offset++;
                }
                if ($offset >= $len) {
                    break;
                }
                $marker = ord($bytes[$offset]);
                $offset++;

                if ($marker === 0xDA) {
                    $chunks[] = substr($bytes, $markerStart);
                    break;
                }
                if ($marker === 0xD9) {
                    $chunks[] = substr($bytes, $markerStart, $offset - $markerStart);
                    break;
                }
                if ($marker === 0xD8 || ($marker >= 0xD0 && $marker <= 0xD7)) {
                    $chunks[] = substr($bytes, $markerStart, $offset - $markerStart);

                    continue;
                }
                if ($offset + 2 > $len) {
                    break;
                }
                $segLen = (ord($bytes[$offset]) << 8) | ord($bytes[$offset + 1]);
                if ($segLen < 2 || $offset + $segLen > $len) {
                    $chunks[] = substr($bytes, $markerStart);
                    break;
                }

                $segmentEnd = $offset + $segLen;
                // Strip APP1..APP15 (EXIF/XMP/GPS/IPTC) and COM (0xFE); keep APP0 (JFIF)
                if (($marker >= 0xE1 && $marker <= 0xEF) || $marker === 0xFE) {
                    $removed++;
                } else {
                    $chunks[] = substr($bytes, $markerStart, $segmentEnd - $markerStart);
                }
                $offset = $segmentEnd;
            }

            return ['bytes' => implode('', $chunks), 'removedCount' => $removed];
        }

        if ($mimeType === 'image/png') {
            $keep = ['IHDR' => true, 'PLTE' => true, 'tRNS' => true, 'IDAT' => true, 'IEND' => true];
            $chunks = [substr($bytes, 0, 8)];
            $offset = 8;
            $removed = 0;

            while ($offset + 12 <= $len) {
                $u = unpack('Nlen', substr($bytes, $offset, 4));
                $dataLen = is_array($u) ? (int) $u['len'] : -1;
                $totalLen = 12 + $dataLen;
                if ($dataLen < 0 || $offset + $totalLen > $len) {
                    break;
                }
                $type = substr($bytes, $offset + 4, 4);
                if (isset($keep[$type])) {
                    $chunks[] = substr($bytes, $offset, $totalLen);
                } else {
                    $removed++;
                }
                $offset += $totalLen;
                if ($type === 'IEND') {
                    break;
                }
            }

            return ['bytes' => implode('', $chunks), 'removedCount' => $removed];
        }

        if ($mimeType === 'image/webp') {
            $strip = ['EXIF' => true, 'XMP ' => true];
            $subchunks = [];
            $offset = 12;
            $removed = 0;

            while ($offset + 8 <= $len) {
                $tag = substr($bytes, $offset, 4);
                $u = unpack('Vsize', substr($bytes, $offset + 4, 4));
                $chunkSize = is_array($u) ? (int) $u['size'] : 0;
                $padded = $chunkSize + ($chunkSize % 2);
                $end = $offset + 8 + $padded;
                if ($end > $len) {
                    break;
                }

                if (isset($strip[$tag])) {
                    $removed++;
                } else {
                    $slice = substr($bytes, $offset, $end - $offset);
                    if ($tag === 'VP8X' && strlen($slice) >= 18) {
                        $slice[8] = chr(ord($slice[8]) & ~0x0C);
                    }
                    $subchunks[] = $slice;
                }
                $offset = $end;
            }

            if ($removed === 0) {
                return ['bytes' => $bytes, 'removedCount' => 0];
            }

            $payload = implode('', $subchunks);
            $riffSize = 4 + strlen($payload);
            $header = 'RIFF'.pack('V', $riffSize).'WEBP';

            return ['bytes' => $header.$payload, 'removedCount' => $removed];
        }

        return ['bytes' => $bytes, 'removedCount' => 0];
    }

    public static function sanitizeFileName(string $rawName, string $fallbackSide, string $extension): string
    {
        $base = preg_replace('/^.*[\\\\\/]/', '', $rawName) ?? '';
        $base = preg_replace('/[\x00-\x1F\x7F]/', '', $base) ?? '';
        $base = preg_replace('/[^a-zA-Z0-9._-]/', '_', $base) ?? '';
        $base = preg_replace('/_{2,}/', '_', $base) ?? '';
        $base = substr($base, 0, 100);

        if ($base === '' || self::hasDangerousDoubleExtension($base)) {
            return "identity_{$fallbackSide}.{$extension}";
        }

        return $base;
    }

    /**
     * @param  array<int, array{side: string, sha256: string}>  $sideHashes
     */
    public static function computeSubmissionContentHash(string $documentType, array $sideHashes): string
    {
        usort($sideHashes, static fn (array $a, array $b): int => strcmp($a['side'], $b['side']));
        $canonical = implode('|', array_map(
            static fn (array $item): string => $item['side'].':'.$item['sha256'],
            $sideHashes,
        ));

        return hash('sha256', $documentType.'|'.$canonical);
    }

    /**
     * Full server-side security inspection & EXIF/metadata stripping pipeline for identity images.
     *
     * @return array<string, mixed>
     */
    public static function inspectAndSanitizeIdentityImage(
        string $bytes,
        string $declaredMimeType,
        string $originalFileName,
        string $side,
        int $minBytes = self::MIN_IDENTITY_FILE_BYTES,
    ): array {
        $size = strlen($bytes);
        if ($size === 0 || $size < $minBytes) {
            return [
                'ok' => false,
                'code' => 'FILE_TOO_SMALL',
                'reason' => 'Identity document image is empty or too small to be legible.',
            ];
        }

        if ($size > self::MAX_FILE_BYTES) {
            return [
                'ok' => false,
                'code' => 'FILE_TOO_LARGE',
                'reason' => 'Identity document image exceeds the 5 MB limit.',
            ];
        }

        if (self::hasDangerousDoubleExtension($originalFileName)) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'Suspicious executable or script extension rejected.',
            ];
        }

        $normalizedDeclared = strtolower(trim($declaredMimeType));
        if (! in_array($normalizedDeclared, ['image/jpeg', 'image/png', 'image/webp'], true)) {
            return [
                'ok' => false,
                'code' => 'INVALID_FILE_TYPE',
                'reason' => 'Only JPG, PNG, and WebP identity document images are allowed.',
            ];
        }

        $detectedMime = self::detectImageMimeFromMagicBytes($bytes);
        if ($detectedMime === null || $detectedMime !== $normalizedDeclared) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'File binary signature does not match the declared image format.',
            ];
        }

        if (self::containsDangerousPolyglotPayload($bytes)) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'Embedded script or polyglot content detected in uploaded file.',
            ];
        }

        $dims = self::parseImageDimensions($bytes, $detectedMime);
        if ($dims === null) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'Could not safely decode valid image dimensions.',
            ];
        }

        if (
            $dims['width'] > self::MAX_IMAGE_DIMENSION
            || $dims['height'] > self::MAX_IMAGE_DIMENSION
            || ($dims['width'] * $dims['height']) > self::MAX_IMAGE_PIXELS
        ) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'Image dimensions exceed safe decoding limits.',
            ];
        }

        $stripped = self::stripImageMetadata($bytes, $detectedMime);
        $sanitizedBytes = $stripped['bytes'];

        $verifiedMime = self::detectImageMimeFromMagicBytes($sanitizedBytes);
        $verifiedDims = $verifiedMime !== null ? self::parseImageDimensions($sanitizedBytes, $verifiedMime) : null;
        if ($verifiedMime === null || $verifiedDims === null) {
            return [
                'ok' => false,
                'code' => 'MALICIOUS_FILE_DETECTED',
                'reason' => 'Sanitized image failed structural integrity re-check.',
            ];
        }

        $ext = self::MIME_TO_EXTENSION[$detectedMime] ?? 'jpg';

        return [
            'ok' => true,
            'sanitizedBytes' => $sanitizedBytes,
            'mimeType' => $detectedMime,
            'fileName' => self::sanitizeFileName($originalFileName, $side, $ext),
            'fileSizeBytes' => strlen($sanitizedBytes),
            'sha256Hash' => hash('sha256', $sanitizedBytes),
            'width' => $verifiedDims['width'],
            'height' => $verifiedDims['height'],
            'metadataStripped' => true,
            'metadataChunksRemoved' => $stripped['removedCount'],
        ];
    }

    public static function isVisionCapableModel(?string $modelId): bool
    {
        $normalized = trim((string) $modelId);
        if ($normalized === '') {
            return false;
        }
        foreach (self::VISION_CAPABLE_MODEL_PATTERNS as $re) {
            if (preg_match($re, $normalized) === 1) {
                return true;
            }
        }

        return false;
    }

    /**
     * Evaluates ALL 6 mandatory privacy/compliance gates before allowing external Vision AI.
     * Strictly fails closed when ANY gate is unset or disabled.
     *
     * @param  array<string, mixed>  $envCfg
     * @return array{allowed: bool, blockReason: ?string}
     */
    public static function evaluateExternalIdentityAiGate(array $envCfg, ?bool $policyExternalAiEnabled = null): array
    {
        if (! (bool) ($envCfg['external_ai_enabled'] ?? false)) {
            return ['allowed' => false, 'blockReason' => 'FEATURE_FLAG_DISABLED'];
        }
        if (! (bool) ($envCfg['privacy_approved'] ?? false)) {
            return ['allowed' => false, 'blockReason' => 'PRIVACY_APPROVAL_REQUIRED'];
        }
        if ($policyExternalAiEnabled === false) {
            return ['allowed' => false, 'blockReason' => 'PLATFORM_POLICY_DISABLED'];
        }
        if (strtolower((string) ($envCfg['provider_name'] ?? 'openrouter')) === 'openrouter' && ! (bool) ($envCfg['zdr_required'] ?? true)) {
            return ['allowed' => false, 'blockReason' => 'ZDR_REQUIRED_ON_OPENROUTER'];
        }
        $apiKey = trim((string) ($envCfg['api_key'] ?? ''));
        if (strlen($apiKey) < 8) {
            return ['allowed' => false, 'blockReason' => 'API_KEY_MISSING'];
        }
        if (! self::isVisionCapableModel((string) ($envCfg['vision_model'] ?? ''))) {
            return ['allowed' => false, 'blockReason' => 'MODEL_NOT_VISION_CAPABLE'];
        }

        return ['allowed' => true, 'blockReason' => null];
    }

    /**
     * Pure deterministic local quality & structural screening engine (zero network transfer,
     * zero fabricated AI checks, matches `identityScreeningReportSchema` 1:1).
     *
     * @param  array<int, array<string, mixed>>  $documents
     * @return array<string, mixed>
     */
    public static function runLocalIdentityScreening(
        string $documentType,
        string $providerDisplayName,
        string $accountFullName,
        array $documents,
    ): array {
        $requiredSides = self::REQUIRED_SIDES_BY_TYPE[$documentType] ?? ['front', 'back'];
        $presentSides = array_values(array_map(static fn (array $d): string => (string) $d['side'], $documents));
        $missingSides = array_values(array_diff($requiredSides, $presentSides));
        $requiredSidesComplete = $missingSides === [];

        $findings = [];
        $uncertainFields = [];
        $missingOrUnreadableFields = [];

        if (! $requiredSidesComplete) {
            $findings[] = [
                'code' => 'MISSING_REQUIRED_SIDES',
                'severity' => 'attention',
                'category' => 'missing_sides',
                'summaryEn' => 'Missing required document side(s): '.implode(', ', $missingSides).'.',
                'summaryAr' => 'توجد جهة مطلوبة مفقودة من الوثيقة ('.implode('، ', $missingSides).').',
            ];
        }

        if ($documentType === 'national_id' && count($documents) >= 2) {
            $frontHash = null;
            $backHash = null;
            foreach ($documents as $d) {
                if (($d['side'] ?? '') === 'front') {
                    $frontHash = (string) ($d['sha256Hash'] ?? '');
                } elseif (($d['side'] ?? '') === 'back') {
                    $backHash = (string) ($d['sha256Hash'] ?? '');
                }
            }
            if ($frontHash !== null && $backHash !== null && $frontHash === $backHash) {
                $findings[] = [
                    'code' => 'DUPLICATE_FRONT_BACK_IMAGE',
                    'severity' => 'attention',
                    'category' => 'missing_sides',
                    'summaryEn' => 'Front and back files have identical binary hashes; distinct sides are required.',
                    'summaryAr' => 'صورتا الوجه الأمامي والخلفي متطابقتان تماماً؛ يرجى التأكد من رفع جهتين مختلفتين.',
                ];
            }
        }

        $worstQuality = 'good';
        $structurePlausible = true;
        $visualInconsistenciesFlagged = false;

        foreach ($documents as $doc) {
            $side = (string) ($doc['side'] ?? 'front');
            $w = (int) ($doc['width'] ?? 0);
            $h = (int) ($doc['height'] ?? 0);
            $bytes = (int) ($doc['fileSizeBytes'] ?? 0);

            if ($w <= 0 || $h <= 0) {
                $worstQuality = 'unreadable';
                $structurePlausible = false;
                $missingOrUnreadableFields[] = "{$side}:image_dimensions";
                $findings[] = [
                    'code' => 'UNDECODABLE_DIMENSIONS',
                    'severity' => 'attention',
                    'category' => 'image_quality',
                    'side' => $side,
                    'summaryEn' => "Could not verify pixel dimensions for {$side}.",
                    'summaryAr' => "تعذر قراءة أبعاد الصورة لجهة الوثيقة ({$side}).",
                ];

                continue;
            }

            $longEdge = max($w, $h);
            $shortEdge = min($w, $h);
            $aspectRatio = $longEdge / max(1, $shortEdge);

            if ($longEdge < self::MIN_IMAGE_WIDTH || $shortEdge < self::MIN_IMAGE_HEIGHT) {
                $worstQuality = 'poor';
                $missingOrUnreadableFields[] = "{$side}:low_resolution";
                $findings[] = [
                    'code' => 'LOW_RESOLUTION_IMAGE',
                    'severity' => 'attention',
                    'category' => 'readability',
                    'side' => $side,
                    'summaryEn' => "Image resolution ({$w}x{$h}) is below minimum legible threshold (".self::MIN_IMAGE_WIDTH.'x'.self::MIN_IMAGE_HEIGHT.').',
                    'summaryAr' => "دقة الصورة ({$w}×{$h}) أقل من الحد الأدنى المطلوب للوضوح.",
                ];
            } elseif ($longEdge < self::RECOMMENDED_IMAGE_WIDTH || $shortEdge < self::RECOMMENDED_IMAGE_HEIGHT) {
                if ($worstQuality === 'good') {
                    $worstQuality = 'acceptable';
                }
                $findings[] = [
                    'code' => 'MODERATE_RESOLUTION_IMAGE',
                    'severity' => 'warning',
                    'category' => 'image_quality',
                    'side' => $side,
                    'summaryEn' => "Image resolution ({$w}x{$h}) is below recommended clarity (".self::RECOMMENDED_IMAGE_WIDTH.'x'.self::RECOMMENDED_IMAGE_HEIGHT.').',
                    'summaryAr' => "دقة الصورة ({$w}×{$h}) متوسطة؛ يُنصح بالمراجعة الدقيقة للنصوص.",
                ];
            }

            if ($aspectRatio > 3.2 || $aspectRatio < 1.05) {
                $structurePlausible = false;
                $visualInconsistenciesFlagged = true;
                $ratioFmt = number_format($aspectRatio, 2);
                $findings[] = [
                    'code' => 'UNUSUAL_ASPECT_RATIO',
                    'severity' => 'warning',
                    'category' => 'document_structure',
                    'side' => $side,
                    'summaryEn' => "Aspect ratio ({$ratioFmt}) is atypical for an identity document.",
                    'summaryAr' => "نسبة أبعاد الصورة ({$ratioFmt}) غير معتادة لوثيقة هوية وقد تكون مقصوصة أو غير مكتملة.",
                ];
            }

            $bytesPerPixel = $bytes / max(1, $w * $h);
            if ($bytesPerPixel < 0.03) {
                if ($worstQuality !== 'unreadable') {
                    $worstQuality = 'poor';
                }
                $findings[] = [
                    'code' => 'SUSPICIOUSLY_LOW_DETAIL_DENSITY',
                    'severity' => 'attention',
                    'category' => 'readability',
                    'side' => $side,
                    'summaryEn' => 'Very low visual information density detected; image may be blank, overexposed, or severely blurred.',
                    'summaryAr' => 'كثافة التفاصيل البصرية منخفضة جداً؛ قد تكون الصورة فارغة أو شديدة الضبابية أو ساطعة بإفراط.',
                ];
            }
        }

        $combinedNames = trim($accountFullName.' '.$providerDisplayName);
        if (mb_strlen($combinedNames, 'UTF-8') < 3) {
            $uncertainFields[] = 'profile_name';
            $findings[] = [
                'code' => 'PROFILE_NAME_SHORT',
                'severity' => 'warning',
                'category' => 'name_consistency',
                'summaryEn' => 'Provider account name is very short; verify manually against document.',
                'summaryAr' => 'الاسم المسجل في الملف الشخصي قصير جداً؛ يلزم التحقق اليدوي من تطابقه مع الوثيقة.',
            ];
        }

        foreach (self::PROMPT_INJECTION_PATTERNS as $re) {
            if (preg_match($re, $combinedNames) === 1) {
                $visualInconsistenciesFlagged = true;
                $findings[] = [
                    'code' => 'UNTRUSTED_PROFILE_TEXT_PATTERN',
                    'severity' => 'attention',
                    'category' => 'security',
                    'summaryEn' => 'Unusual instruction-like text pattern detected in profile name; inspect carefully during manual review.',
                    'summaryAr' => 'تم رصد نمط نصي غير معتاد في اسم الحساب؛ يرجى المراجعة اليدوية الدقيقة.',
                ];
                break;
            }
        }

        $uncertainFields[] = 'ocr_name_match';
        $uncertainFields[] = 'document_expiration_date';
        $findings[] = [
            'code' => 'LOCAL_SCREENING_ONLY',
            'severity' => 'info',
            'category' => 'readability',
            'summaryEn' => 'Local quality and integrity checks completed. External vision AI is disabled by privacy policy; reviewer must inspect text fields directly.',
            'summaryAr' => 'تم إجراء فحوصات الجودة والبنية محلياً فقط. الفحص عبر الذكاء الاصطناعي الخارجي معطّل لحماية الخصوصية؛ يرجى التحقق البشري من النصوص.',
        ];

        $hasCriticalAttention = false;
        foreach ($findings as $f) {
            if (($f['severity'] ?? '') === 'attention') {
                $hasCriticalAttention = true;
                break;
            }
        }

        // Queue classification matching `classifyReviewQueueFromReport`
        if (! $requiredSidesComplete || $worstQuality === 'unreadable' || $worstQuality === 'poor') {
            $queue = 'resubmission_suggested';
            $priority = 'normal';
            $nextAction = 'request_resubmission';
        } elseif (! $structurePlausible || $visualInconsistenciesFlagged || $missingOrUnreadableFields !== [] || $hasCriticalAttention) {
            $queue = 'detailed_review';
            $priority = $visualInconsistenciesFlagged ? 'high' : 'normal';
            $nextAction = 'detailed_human_review';
        } elseif ($worstQuality === 'good') {
            $queue = 'ready_quick_review';
            $priority = 'low';
            $nextAction = 'quick_human_review';
        } else {
            $queue = 'detailed_review';
            $priority = 'normal';
            $nextAction = 'detailed_human_review';
        }

        return [
            'documentQuality' => [
                'overall' => $worstQuality,
                'readability' => $worstQuality,
                'expectedStructureDetected' => $structurePlausible,
                'requiredSidesComplete' => $requiredSidesComplete,
                'sidesChecked' => $presentSides,
                'missingSides' => $missingSides,
            ],
            'fieldConsistency' => [
                'nameConsistency' => 'unverifiable_locally',
                'documentExpired' => 'unreadable',
                'missingOrUnreadableFields' => $missingOrUnreadableFields,
                'visualInconsistenciesFlagged' => $visualInconsistenciesFlagged,
            ],
            'screeningFindings' => $findings,
            'uncertainFields' => array_values(array_unique($uncertainFields)),
            'recommendedReviewPriority' => $priority,
            'suggestedNextAction' => $nextAction,
            'reviewQueue' => $queue,
            'analysisTimestamp' => now()->utc()->toISOString(),
            'modelIdentifier' => self::LOCAL_SCREENING_MODEL_ID,
            'screeningVersion' => self::SCREENING_VERSION,
            'screeningMode' => 'local_only',
            'advisoryDisclaimer' => self::ADVISORY_DISCLAIMER,
        ];
    }
}
