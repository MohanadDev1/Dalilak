<?php

namespace App\Support;

use ZipArchive;

/**
 * Strict server-side binary inspection & URL hardening for R06 order deliveries (`F-037`, `T-SEC-20`).
 *
 * Parity with `src/features/requests/delivery/file-security.ts` and `constants.ts`:
 * - Exact 9 allowed MIME types (JPG, PNG, WEBP, PDF, ZIP, TXT, DOCX, XLSX, PPTX).
 * - Per-file max 10 MB, per-submission max 5 files, per-request cumulative max 25 MB.
 * - Blocks dangerous/scriptable extensions including double-extension spoofing (`report.pdf.exe`).
 * - Verifies Magic Bytes, rejects PE/ELF/Mach-O/shebang/HTML/SVG/PHP payloads, validates
 *   UTF-8 printable text for `text/plain`, and verifies OOXML ZIP archive entries contain
 *   `[Content_Types].xml` + expected office directory (`word/`, `xl/`, `ppt/`).
 * - External HTTPS links strictly require `https://`, reject credentials, localhost,
 *   IP literals, RFC1918/link-local/CGNAT private domains, and enforce max 5 links.
 */
final class DeliveryFileSecurity
{
    public const MAX_FILE_SIZE_BYTES = 10_485_760; // 10 MB

    public const MAX_FILES_PER_SUBMISSION = 5;

    public const MAX_TOTAL_BYTES_PER_REQUEST = 26_214_400; // 25 MB

    public const MAX_EXTERNAL_LINKS = 5;

    /** @var array<string, string> */
    public const MIME_TO_EXTENSION = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'application/pdf' => 'pdf',
        'application/zip' => 'zip',
        'text/plain' => 'txt',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => 'docx',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => 'xlsx',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation' => 'pptx',
    ];

    /** @var array<string, string> */
    public const EXTENSION_TO_MIME = [
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'webp' => 'image/webp',
        'pdf' => 'application/pdf',
        'zip' => 'application/zip',
        'txt' => 'text/plain',
        'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ];

    /** @var array<string, true> */
    public const BLOCKED_EXTENSIONS = [
        'html' => true, 'htm' => true, 'xhtml' => true, 'mhtml' => true,
        'svg' => true, 'svgz' => true, 'exe' => true, 'dll' => true,
        'bat' => true, 'cmd' => true, 'sh' => true, 'bash' => true,
        'zsh' => true, 'ps1' => true, 'psm1' => true, 'js' => true,
        'mjs' => true, 'cjs' => true, 'jsx' => true, 'ts' => true,
        'tsx' => true, 'php' => true, 'phtml' => true, 'phar' => true,
        'py' => true, 'pyc' => true, 'rb' => true, 'pl' => true,
        'cgi' => true, 'jar' => true, 'war' => true, 'ear' => true,
        'msi' => true, 'msp' => true, 'vbs' => true, 'vbe' => true,
        'wsf' => true, 'wsh' => true, 'scr' => true, 'com' => true,
        'pif' => true, 'hta' => true, 'apk' => true, 'dmg' => true,
        'pkg' => true, 'iso' => true, 'lnk' => true, 'reg' => true,
        'inf' => true, 'swf' => true, 'xml' => true,
    ];

    /** @var array<string, true> */
    public const INLINE_PREVIEWABLE_MIMES = [
        'image/jpeg' => true,
        'image/png' => true,
        'image/webp' => true,
        'application/pdf' => true,
    ];

    /**
     * Validates delivery file metadata + binary magic bytes + polyglot/executable blocks.
     *
     * @return array{ok: true, mimeType: string, extension: string, safeFileName: string, fileSize: int, sha256Hex: string}|array{ok: false, errorCode: string}
     */
    public static function inspectUploadedBytes(
        string $originalName,
        ?string $declaredMime,
        string $bytes,
    ): array {
        $size = strlen($bytes);
        if ($size <= 0) {
            return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
        }
        if ($size > self::MAX_FILE_SIZE_BYTES) {
            return ['ok' => false, 'errorCode' => 'FILE_TOO_LARGE'];
        }

        // Normalize & reject path traversal / control chars / blocked double extensions
        $trimmed = trim(str_replace("\0", '', $originalName));
        $baseName = basename(str_replace('\\', '/', $trimmed));
        if ($baseName === '' || str_contains($baseName, '..') || preg_match('/[\x00-\x1F\x7F]/', $baseName) === 1) {
            return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $segments = explode('.', $baseName);
        if (count($segments) < 2) {
            return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        // Reject any dangerous extension anywhere in the filename (e.g. `report.pdf.exe` or `doc.html.txt`)
        for ($i = 1, $len = count($segments); $i < $len; $i++) {
            $seg = strtolower(trim($segments[$i]));
            if ($seg !== '' && isset(self::BLOCKED_EXTENSIONS[$seg])) {
                return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
            }
        }

        $ext = strtolower(trim((string) end($segments)));
        $mimeFromExt = self::EXTENSION_TO_MIME[$ext] ?? null;
        if ($mimeFromExt === null) {
            return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $normalizedDeclared = strtolower(trim((string) $declaredMime));
        if ($normalizedDeclared !== '' && $normalizedDeclared !== 'application/octet-stream') {
            if ($normalizedDeclared === 'image/jpg') {
                $normalizedDeclared = 'image/jpeg';
            } elseif ($normalizedDeclared === 'application/x-zip-compressed') {
                $normalizedDeclared = 'application/zip';
            }

            if (! isset(self::MIME_TO_EXTENSION[$normalizedDeclared])) {
                return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
            }

            // Declared MIME must match extension MIME (prevents extension/MIME mismatch spoofing)
            if ($normalizedDeclared !== $mimeFromExt) {
                return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
            }
        }

        if (! self::verifyMagicBytesAndPayload($bytes, $mimeFromExt)) {
            return ['ok' => false, 'errorCode' => 'INVALID_FILE_TYPE'];
        }

        $canonicalExt = self::MIME_TO_EXTENSION[$mimeFromExt];

        return [
            'ok' => true,
            'mimeType' => $mimeFromExt,
            'extension' => $canonicalExt,
            'safeFileName' => self::sanitizeFileName($baseName, $canonicalExt),
            'fileSize' => $size,
            'sha256Hex' => hash('sha256', $bytes),
        ];
    }

    public static function sanitizeFileName(string $baseName, string $canonicalExt): string
    {
        $stem = pathinfo($baseName, PATHINFO_FILENAME);
        $cleanStem = preg_replace('/[^a-zA-Z0-9\p{Arabic}_ -]+/u', '_', $stem) ?? 'delivery';
        $cleanStem = trim(preg_replace('/\s+/', '_', $cleanStem) ?? 'delivery', '._-');
        if ($cleanStem === '') {
            $cleanStem = 'delivery';
        }
        $cleanStem = mb_substr($cleanStem, 0, 80, 'UTF-8');

        return "{$cleanStem}.{$canonicalExt}";
    }

    public static function verifyMagicBytesAndPayload(string $bytes, string $mimeType): bool
    {
        $len = strlen($bytes);
        if ($len < 2) {
            return false;
        }

        // Global anti-executable & anti-script header check (PE/MZ, ELF, Mach-O, shebang)
        if (
            str_starts_with($bytes, 'MZ')
            || str_starts_with($bytes, "\x7FELF")
            || str_starts_with($bytes, "\xCA\xFE\xBA\xBE")
            || str_starts_with($bytes, "\xCF\xFA\xED\xFE")
            || str_starts_with($bytes, "\xCE\xFA\xED\xFE")
            || str_starts_with($bytes, "\xFE\xED\xFA\xCE")
            || str_starts_with($bytes, "\xFE\xED\xFA\xCF")
            || str_starts_with($bytes, '#!')
        ) {
            return false;
        }

        return match ($mimeType) {
            'image/jpeg' => $len >= 3
                && $bytes[0] === "\xFF"
                && $bytes[1] === "\xD8"
                && $bytes[2] === "\xFF",
            'image/png' => $len >= 8
                && str_starts_with($bytes, "\x89PNG\r\n\x1A\n"),
            'image/webp' => $len >= 12
                && substr($bytes, 0, 4) === 'RIFF'
                && substr($bytes, 8, 4) === 'WEBP',
            'application/pdf' => $len >= 5
                && str_starts_with($bytes, '%PDF-'),
            'text/plain' => self::verifySafePlainText($bytes),
            'application/zip' => self::verifyZipHeader($bytes),
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' => self::verifyOoxmlZip($bytes, 'word/'),
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' => self::verifyOoxmlZip($bytes, 'xl/'),
            'application/vnd.openxmlformats-officedocument.presentationml.presentation' => self::verifyOoxmlZip($bytes, 'ppt/'),
            default => false,
        };
    }

    /**
     * Validates external HTTPS delivery links (`T-SEC-20`):
     * - Max 5 links, valid public `https://` URLs only.
     * - Blocks `http:`, `javascript:`, `data:`, `file:`, credentials (`user:pass@`),
     *   localhost, `.local`/`.internal`/`.localhost`, IPv4/IPv6 literals, and private hosts.
     *
     * @param  mixed  $rawLinks
     * @return array{ok: true, links: array<int, array{label: string, url: string}>}|array{ok: false, errorCode: string}
     */
    public static function validateExternalLinks(mixed $rawLinks): array
    {
        if ($rawLinks === null || $rawLinks === '' || $rawLinks === []) {
            return ['ok' => true, 'links' => []];
        }

        if (is_string($rawLinks)) {
            $decoded = json_decode($rawLinks, true);
            if (! is_array($decoded)) {
                return ['ok' => false, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
            }
            $rawLinks = $decoded;
        }

        if (! is_array($rawLinks) || ! array_is_list($rawLinks)) {
            return ['ok' => false, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
        }

        if (count($rawLinks) > self::MAX_EXTERNAL_LINKS) {
            return ['ok' => false, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
        }

        $out = [];
        foreach ($rawLinks as $entry) {
            if (! is_array($entry)) {
                return ['ok' => false, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
            }

            $url = trim((string) ($entry['url'] ?? ''));
            $label = trim((string) ($entry['label'] ?? ''));

            if (! self::isSafePublicHttpsUrl($url)) {
                return ['ok' => false, 'errorCode' => 'INVALID_EXTERNAL_LINK'];
            }

            $finalLabel = $label !== '' ? mb_substr($label, 0, 120, 'UTF-8') : mb_substr($url, 0, 120, 'UTF-8');
            $out[] = [
                'label' => $finalLabel,
                'url' => $url,
            ];
        }

        return ['ok' => true, 'links' => $out];
    }

    public static function isSafePublicHttpsUrl(string $rawUrl): bool
    {
        if ($rawUrl === '' || strlen($rawUrl) > 1000 || preg_match('/[\x00-\x1F\x7F\s]/', $rawUrl) === 1) {
            return false;
        }

        if (! str_starts_with(strtolower($rawUrl), 'https://')) {
            return false;
        }

        $parts = parse_url($rawUrl);
        if (! is_array($parts)) {
            return false;
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        if ($scheme !== 'https') {
            return false;
        }

        // Disallow credentials in URL (`https://user:pass@host`)
        if (isset($parts['user']) || isset($parts['pass'])) {
            return false;
        }

        $host = strtolower(trim((string) ($parts['host'] ?? ''), '[]'));
        if ($host === '' || ! str_contains($host, '.')) {
            return false;
        }

        if (
            $host === 'localhost'
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
            || str_ends_with($host, '.home.arpa')
            || str_ends_with($host, '.lan')
        ) {
            return false;
        }

        // Reject raw IPv4 or IPv6 literals (prevents SSRF / internal network links like 127.0.0.1, 169.254.169.254, ::1)
        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            return false;
        }

        // Reject hex/octal/integer IP encodings
        if (preg_match('/^(0x[0-9a-f]+|\d+)$/i', $host) === 1) {
            return false;
        }

        return filter_var($rawUrl, FILTER_VALIDATE_URL) !== false;
    }

    private static function verifySafePlainText(string $bytes): bool
    {
        // Reject NUL bytes & non-UTF8 binary disguised as text
        if (str_contains($bytes, "\0")) {
            return false;
        }
        if (! mb_check_encoding($bytes, 'UTF-8')) {
            return false;
        }

        // Reject active HTML / SVG / XML / PHP markup polyglots inside `.txt`
        $sample = ltrim(strtolower(substr($bytes, 0, 2048)));
        $forbiddenPrefixes = [
            '<!doctype html',
            '<html',
            '<script',
            '<svg',
            '<?php',
            '<?xml',
        ];
        foreach ($forbiddenPrefixes as $prefix) {
            if (str_starts_with($sample, $prefix)) {
                return false;
            }
        }
        if (preg_match('/<\s*script\b|<\s*svg\b|<\s*iframe\b|<\?php\b/i', $sample) === 1) {
            return false;
        }

        return true;
    }

    private static function verifyZipHeader(string $bytes): bool
    {
        return strlen($bytes) >= 4
            && (
                str_starts_with($bytes, "PK\x03\x04")
                || str_starts_with($bytes, "PK\x05\x06")
                || str_starts_with($bytes, "PK\x07\x08")
            );
    }

    private static function verifyOoxmlZip(string $bytes, string $requiredDirPrefix): bool
    {
        if (! self::verifyZipHeader($bytes)) {
            return false;
        }

        // Fast-check ZipArchive structure when php_zip is available, with binary signature fallback
        if (class_exists(ZipArchive::class)) {
            $tmp = tempnam(sys_get_temp_dir(), 'dlk_ooxml_');
            if ($tmp === false) {
                return false;
            }
            try {
                file_put_contents($tmp, $bytes);
                $zip = new ZipArchive;
                if ($zip->open($tmp) !== true) {
                    return false;
                }
                $hasContentTypes = $zip->locateName('[Content_Types].xml') !== false;
                $hasRequiredDir = false;
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    $entryName = (string) $zip->getNameIndex($i);
                    if (str_starts_with($entryName, $requiredDirPrefix)) {
                        $hasRequiredDir = true;
                        break;
                    }
                }
                $zip->close();

                return $hasContentTypes && $hasRequiredDir;
            } finally {
                @unlink($tmp);
            }
        }

        return str_contains($bytes, '[Content_Types].xml') && str_contains($bytes, $requiredDirPrefix);
    }
}
