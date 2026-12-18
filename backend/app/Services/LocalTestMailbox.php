<?php

namespace App\Services;

final class LocalTestMailbox
{
    /**
     * Records an outgoing OTP email inside an isolated local/testing mailbox file
     * (NEVER to application logs or stdout) when DALILAK_LOCAL_MAILBOX=true.
     */
    public function record(string $to, string $purpose, string $code, string $locale, int $expiryMinutes): void
    {
        if (! app()->environment('local', 'testing')) {
            return;
        }
        if (! (bool) config('dalilak.auth.local_mailbox_enabled', false)) {
            return;
        }

        $path = (string) config('dalilak.auth.local_mailbox_path', storage_path('app/private/local-mailbox.jsonl'));
        $dir = dirname($path);
        if (! is_dir($dir)) {
            @mkdir($dir, 0750, true);
        }

        $entry = json_encode([
            'to' => strtolower(trim($to)),
            'purpose' => $purpose,
            'code' => $code,
            'locale' => $locale,
            'expiryMinutes' => $expiryMinutes,
            'sentAt' => now()->utc()->toISOString(),
        ], JSON_UNESCAPED_UNICODE);

        if (is_string($entry)) {
            @file_put_contents($path, $entry.PHP_EOL, FILE_APPEND | LOCK_EX);
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    public function latestFor(string $email, ?string $purpose = null): ?array
    {
        if (! app()->environment('local', 'testing')) {
            return null;
        }

        $path = (string) config('dalilak.auth.local_mailbox_path', storage_path('app/private/local-mailbox.jsonl'));
        if (! is_file($path)) {
            return null;
        }

        $lines = @file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if (! is_array($lines)) {
            return null;
        }

        $targetEmail = strtolower(trim($email));
        for ($i = count($lines) - 1; $i >= 0; $i--) {
            $decoded = json_decode($lines[$i], true);
            if (! is_array($decoded)) {
                continue;
            }
            if (($decoded['to'] ?? null) !== $targetEmail) {
                continue;
            }
            if ($purpose !== null && ($decoded['purpose'] ?? null) !== $purpose) {
                continue;
            }

            return $decoded;
        }

        return null;
    }

    public function clear(): void
    {
        if (! app()->environment('local', 'testing')) {
            return;
        }

        $path = (string) config('dalilak.auth.local_mailbox_path', storage_path('app/private/local-mailbox.jsonl'));
        if (is_file($path)) {
            @unlink($path);
        }
    }
}
