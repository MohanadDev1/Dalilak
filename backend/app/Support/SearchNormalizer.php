<?php

namespace App\Support;

use Illuminate\Database\ConnectionInterface;

/**
 * Bilingual Arabic/English search sanitizer, normalizer, tokenizer, and
 * city/district alias resolver matching `src/features/search/utils.ts`.
 */
final class SearchNormalizer
{
    public const MAX_QUERY_LENGTH = 120;

    public const MAX_TOKENS = 12;

    /** @var array<int, string> */
    private const STOP_WORDS = [
        'في', 'من', 'على', 'الى', 'عن', 'مع', 'او', 'و', 'ال', 'هذا', 'هذه', 'ذلك',
        'خدمه', 'خدمات', 'مقدم', 'ابحث', 'اريد', 'مطلوب', 'تقديم', 'عمل',
        'in', 'on', 'at', 'of', 'for', 'to', 'and', 'or', 'the', 'a', 'an', 'with', 'by', 'service', 'services',
    ];

    /**
     * Built-in Yemen city aliases (supplements `public.locations` for resilient
     * transliteration matching such as `Sana'a` / `Sanaa` / `صنعاء`).
     *
     * @var array<int, array<int, string>>
     */
    private const CITY_ALIAS_GROUPS = [
        ['sanaa', "sana'a", 'صنعاء', 'صنعا', 'امانة العاصمة', 'أمانة العاصمة'],
        ['aden', 'عدن'],
        ['taiz', 'taizz', 'تعز'],
        ['ibb', 'اب', 'إب'],
        ['hudaydah', 'hodeidah', 'al-hudaydah', 'الحديدة', 'الحديده', 'حديدة'],
        ['mukalla', 'al-mukalla', 'المكلا', 'مكلا', 'حضرموت', 'hadramout', 'hadhramaut'],
        ['dhamar', 'ذمار'],
        ['marib', 'maarib', 'مارب', 'مأرب'],
        ['sayun', 'seiyun', 'سيئون', 'سيون'],
        ['hajjah', 'حجة', 'حجه'],
        ['amran', 'عمران'],
        ['lahij', 'lahj', 'لحج'],
        ['abyan', 'أبين', 'ابين'],
        ['shabwah', 'shabwa', 'شبوة', 'شبوه'],
    ];

    public static function sanitizeQuery(?string $raw): string
    {
        if ($raw === null) {
            return '';
        }

        $cleaned = preg_replace('/[\x{0000}-\x{001F}\x{007F}-\x{009F}\x{200B}-\x{200D}\x{FEFF}]/u', '', $raw) ?? '';
        $cleaned = preg_replace('/[<>\\\\;]/u', ' ', $cleaned) ?? '';
        $cleaned = preg_replace('/\s+/u', ' ', $cleaned) ?? '';

        return mb_substr(trim($cleaned), 0, self::MAX_QUERY_LENGTH, 'UTF-8');
    }

    public static function normalizeDigits(string $input): string
    {
        $arabicIndic = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
        $extendedIndic = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
        $ascii = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

        return str_replace([...$arabicIndic, ...$extendedIndic], [...$ascii, ...$ascii], $input);
    }

    public static function normalize(?string $input): string
    {
        if ($input === null || $input === '') {
            return '';
        }

        $text = mb_strtolower(self::normalizeDigits($input), 'UTF-8');
        $text = preg_replace('/[\x{0000}-\x{001F}\x{007F}-\x{009F}\x{200B}-\x{200D}\x{FEFF}]/u', '', $text) ?? '';
        // Strip Arabic tashkeel (diacritics) and tatweel
        $text = preg_replace('/[\x{0640}\x{064B}-\x{065F}\x{0670}\x{06D6}-\x{06ED}]/u', '', $text) ?? '';
        // Unify Alef variants
        $text = preg_replace('/[\x{0622}\x{0623}\x{0625}\x{0671}]/u', "\u{0627}", $text) ?? '';
        // Unify Hamza on Waw, Hamza on Yeh / Alef Maksura, Teh Marbuta
        $text = str_replace("\u{0624}", "\u{0648}", $text);
        $text = str_replace(["\u{0626}", "\u{0649}"], "\u{064A}", $text);
        $text = str_replace("\u{0629}", "\u{0647}", $text);
        // Punctuation separators -> spaces
        $text = preg_replace('/[.,\/#!$%^&*;:{}=\-_`~()?"\'،؛؟«»\[\]\\\\|<>+]+/u', ' ', $text) ?? '';
        $text = preg_replace('/\s+/u', ' ', $text) ?? '';

        return trim($text);
    }

    /**
     * @return array{sanitizedQuery: string, normalizedQuery: string, tokens: array<int, string>, coreTokens: array<int, string>}
     */
    public static function tokenize(?string $raw): array
    {
        $sanitized = self::sanitizeQuery($raw);
        $normalized = self::normalize($sanitized);

        if ($normalized === '') {
            return [
                'sanitizedQuery' => '',
                'normalizedQuery' => '',
                'tokens' => [],
                'coreTokens' => [],
            ];
        }

        $parts = array_values(array_filter(explode(' ', $normalized), static fn (string $p): bool => $p !== ''));
        $tokens = [];
        $seen = [];
        foreach ($parts as $part) {
            if (isset($seen[$part])) {
                continue;
            }
            $seen[$part] = true;
            $tokens[] = $part;
            if (count($tokens) >= self::MAX_TOKENS) {
                break;
            }
        }

        $stopSet = array_flip(self::STOP_WORDS);
        $nonStop = array_values(array_filter(
            $tokens,
            static fn (string $t): bool => ! isset($stopSet[$t]) && mb_strlen($t, 'UTF-8') >= 2,
        ));
        $coreTokens = $nonStop !== [] ? $nonStop : $tokens;

        return [
            'sanitizedQuery' => $sanitized,
            'normalizedQuery' => $normalized,
            'tokens' => $tokens,
            'coreTokens' => $coreTokens,
        ];
    }

    /**
     * Resolves bilingual location aliases (combining `public.locations` + Yemen transliteration groups).
     *
     * @return array<int, string>
     */
    public static function resolveLocationAliases(?string $raw, string $level, ConnectionInterface $conn): array
    {
        $normalized = self::normalize($raw);
        if ($normalized === '') {
            return [];
        }

        $aliases = [$normalized => true];

        // 1. Built-in transliteration groups for cities
        if ($level === 'city') {
            foreach (self::CITY_ALIAS_GROUPS as $group) {
                $normGroup = array_map([self::class, 'normalize'], $group);
                if (in_array($normalized, $normGroup, true)) {
                    foreach ($normGroup as $alias) {
                        if ($alias !== '') {
                            $aliases[$alias] = true;
                        }
                    }
                }
            }
        }

        // 2. Match against active `public.locations` rows
        $rows = $conn->table('locations')
            ->where('is_active', true)
            ->where('level', $level === 'area' ? 'district' : 'city')
            ->get(['slug', 'name_ar', 'name_en']);

        foreach ($rows as $row) {
            $candidates = array_filter([
                self::normalize((string) $row->slug),
                self::normalize((string) $row->name_ar),
                self::normalize((string) $row->name_en),
            ]);
            if (in_array($normalized, $candidates, true)) {
                foreach ($candidates as $c) {
                    $aliases[$c] = true;
                }
            }
        }

        return array_slice(array_keys($aliases), 0, 10);
    }

    /**
     * Formats a PHP string array as a safe PostgreSQL `text[]` literal.
     *
     * @param  array<int, string>|null  $values
     */
    public static function toPgTextArray(?array $values): ?string
    {
        if ($values === null) {
            return null;
        }
        if ($values === []) {
            return '{}';
        }

        $escaped = array_map(static function (string $item): string {
            $safe = str_replace(['\\', '"'], ['\\\\', '\\"'], $item);

            return '"'.$safe.'"';
        }, array_values($values));

        return '{'.implode(',', $escaped).'}';
    }
}
