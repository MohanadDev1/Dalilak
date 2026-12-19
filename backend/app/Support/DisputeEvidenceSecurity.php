<?php

namespace App\Support;

/**
 * Strict server-side binary inspection for R07 private dispute evidence (`F-044`, `T-SEC-22`).
 *
 * Parity with `src/features/requests/disputes/evidence-security.ts` plus hardened anti-polyglot &
 * strict UTF-8 / SHA-256 verification:
 * - Strictly private `dispute-evidence` bucket, max 10 MB per file.
 * - Exact 5 allowed MIME types: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/plain`.
 * - Rejects path traversal, control characters, dangerous extensions, and double-extension spoofing.
 * - Verifies magic-byte headers, blocks PE/ELF/Mach-O/shebang/HTML/SVG/PHP/script polyglots,
 *   and enforces valid UTF-8 with zero NUL bytes on `text/plain`.
 * - Returns canonical `sha256Hex` without mutating original evidentiary bytes.
 */
final class DisputeEvidenceSecurity
{
    public const MAX_FILE_SIZE_BYTES = 10_485_760; // 10 MB

    public const SIGNED_URL_TTL_SECONDS = 60;

    /** @var array<string, string> */
    public const MIME_TO_EXTENSION = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'application/pdf' => 'pdf',
        'text/plain' => 'txt',
    ];

    /** @var array<string, string> */
    public const EXTENSION_TO_MIME = [
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'png' => 'image/png',
        'webp' => 'image/webp',
        'pdf' => 'application/pdf',
        'txt' => 'text/plain',
    ];

    /** @var array<string, true> */
    public const BLOCKED_EXTENSIONS = [
        'exe' => true, 'bat' => true, 'cmd' => true, 'com' => true, 'msi' => true,
        'scr' => true, 'js' => true, 'mjs' => true, 'cjs' => true, 'ts' => true,
        'tsx' => true, 'jsx' => true, 'html' => true, 'htm' => true, 'xhtml' => true,
        'mhtml' => true, 'svg' => true, 'svgz' => true, 'xml' => true, 'php' => true,
        'phtml' => true, 'phar' => true, 'sh' => true, 'bash' => true, 'zsh' => true,
        'ps1' => true, 'vbs' => true, 'jar' => true, 'dll' => true, 'so' => true,
        'dylib' => true, 'py' => true, 'rb' => true, 'pl' => true, 'hta' => true,
    ];

    /**
     * @return array{ok: true, mimeType: string, extension: string, safeFileName: string, fileSize: int, sha256Hex: string}|array{ok: false, errorCode: string}
     */
    public static function inspectUploadedBytes(
        string $originalName,
        ?string $declaredMime,
        string $bytes,
    ): array {
        $size = strlen($bytes);
        if ($size <= 0) {
            return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
        }
        if ($size > self::MAX_FILE_SIZE_BYTES) {
            return ['ok' => false, 'errorCode' => 'FILE_TOO_LARGE'];
        }

        $trimmed = trim(str_replace("\0", '', $originalName));
        if (
            $trimmed === ''
            || str_contains($trimmed, '..')
            || str_contains($trimmed, '/')
            || str_contains($trimmed, '\\')
            || preg_match('/[\x00-\x1F\x7F]/', $trimmed) === 1
        ) {
            return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        $segments = explode('.', $trimmed);
        if (count($segments) < 2) {
            return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        // Reject any dangerous extension anywhere in the filename (e.g. `evidence.pdf.exe`, `note.html.txt`)
        for ($i = 1, $len = count($segments); $i < $len; $i++) {
            $seg = strtolower(trim($segments[$i]));
            if ($seg !== '' && isset(self::BLOCKED_EXTENSIONS[$seg])) {
                return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
            }
        }

        $ext = strtolower(trim((string) end($segments)));
        $mimeFromExt = self::EXTENSION_TO_MIME[$ext] ?? null;
        if ($mimeFromExt === null) {
            return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        $normalizedDeclared = strtolower(trim((string) $declaredMime));
        if ($normalizedDeclared === 'image/jpg') {
            $normalizedDeclared = 'image/jpeg';
        }
        if ($normalizedDeclared !== '' && $normalizedDeclared !== 'application/octet-stream') {
            if (! isset(self::MIME_TO_EXTENSION[$normalizedDeclared]) || $normalizedDeclared !== $mimeFromExt) {
                return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
            }
        }

        if (! self::verifyMagicBytesAndAntiPolyglot($bytes, $mimeFromExt)) {
            return ['ok' => false, 'errorCode' => 'EVIDENCE_INVALID'];
        }

        $canonicalExt = self::MIME_TO_EXTENSION[$mimeFromExt];
        $safeDisplayName = mb_substr(
            preg_replace('/[\x00-\x1f"\\\\\/]+/', '_', $trimmed) ?: "evidence.{$canonicalExt}",
            0,
            255,
            'UTF-8',
        );

        return [
            'ok' => true,
            'mimeType' => $mimeFromExt,
            'extension' => $canonicalExt,
            'safeFileName' => $safeDisplayName,
            'fileSize' => $size,
            'sha256Hex' => hash('sha256', $bytes),
        ];
    }

    public static function verifyMagicBytesAndAntiPolyglot(string $bytes, string $mimeType): bool
    {
        $len = strlen($bytes);
        if ($len < 4) {
            return false;
        }

        // Global executable / script header rejection (PE/MZ, ELF, Mach-O, shebang)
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

        $validHeader = match ($mimeType) {
            'image/jpeg' => $bytes[0] === "\xFF" && $bytes[1] === "\xD8" && $bytes[2] === "\xFF",
            'image/png' => $len >= 8 && str_starts_with($bytes, "\x89PNG\r\n\x1A\n"),
            'image/webp' => $len >= 12 && substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP',
            'application/pdf' => $len >= 5 && str_starts_with($bytes, '%PDF-'),
            'text/plain' => self::verifyStrictPlainText($bytes),
            default => false,
        };

        if (! $validHeader) {
            return false;
        }

        // Anti-polyglot payload inspection for images & PDFs (`T-SEC-22`)
        if ($mimeType !== 'text/plain') {
            $headTail = substr($bytes, 0, 65_536);
            if ($len > 65_536) {
                $headTail .= substr($bytes, -16_384);
            }
            $lower = strtolower($headTail);
            if (
                str_contains($lower, '<script')
                || str_contains($lower, '<?php')
                || str_contains($lower, '<!doctype html')
                || str_contains($lower, '<html')
                || str_contains($lower, '<svg')
                || str_contains($lower, '<iframe')
                || str_contains($lower, 'javascript:')
            ) {
                return false;
            }
        }

        return true;
    }

    private static function verifyStrictPlainText(string $bytes): bool
    {
        // Reject NUL bytes & malformed UTF-8 sequences
        if (str_contains($bytes, "\0")) {
            return false;
        }
        if (! mb_check_encoding($bytes, 'UTF-8')) {
            return false;
        }

        $snippet = strtolower(substr($bytes, 0, 65_536));
        if (
            str_contains($snippet, '<!doctype')
            || str_contains($snippet, '<html')
            || str_contains($snippet, '<svg')
            || str_contains($snippet, '<script')
            || str_contains($snippet, '<?php')
            || str_contains($snippet, '<iframe')
            || str_contains($snippet, '<?xml')
        ) {
            return false;
        }

        return true;
    }
}
