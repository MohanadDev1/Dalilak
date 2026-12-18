<?php

namespace App\Support;

final class PasswordPolicy
{
    public const MIN_LENGTH = 8;

    public const MAX_LENGTH = 128;

    /**
     * Mirrors src/features/authentication/constants.ts PASSWORD_COMPLEXITY_REGEX:
     * requires at least one Latin or Arabic letter and at least one digit.
     */
    public const COMPLEXITY_REGEX = '/^(?=.*[A-Za-z\x{0600}-\x{06FF}])(?=.*\d).+$/u';

    public static function isValid(string $password): bool
    {
        $length = mb_strlen($password, 'UTF-8');

        return $length >= self::MIN_LENGTH
            && $length <= self::MAX_LENGTH
            && preg_match(self::COMPLEXITY_REGEX, $password) === 1;
    }

    /**
     * Verifies a plaintext password against a stored hash, supporting migrated
     * Supabase/GoTrue bcrypt hashes (`$2a$`, `$2b$`) as well as Laravel `$2y$`.
     */
    public static function verifyHash(string $plain, ?string $storedHash): bool
    {
        if ($storedHash === null || $storedHash === '') {
            return false;
        }

        if (preg_match('/^\$2[aby]\$\d{2}\$/', $storedHash) === 1) {
            return password_verify($plain, $storedHash);
        }

        try {
            return \Illuminate\Support\Facades\Hash::check($plain, $storedHash);
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Returns true if a migrated `$2a$`/`$2b$` hash or lower-cost hash should be
     * transparently upgraded to the current Laravel `$2y$` bcrypt cost on login.
     */
    public static function needsRehash(string $storedHash): bool
    {
        if (str_starts_with($storedHash, '$2a$') || str_starts_with($storedHash, '$2b$')) {
            return true;
        }

        try {
            return \Illuminate\Support\Facades\Hash::needsRehash($storedHash);
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * @return array<int, string>
     */
    public static function validationRules(): array
    {
        return [
            'required',
            'string',
            'min:'.self::MIN_LENGTH,
            'max:'.self::MAX_LENGTH,
            'regex:'.self::COMPLEXITY_REGEX,
        ];
    }
}
