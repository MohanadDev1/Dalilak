<?php

namespace App\Support\Ai;

use RuntimeException;

/**
 * Typed error raised across the Dalilak R09 AI Service Layer.
 * Preserves exact error codes, HTTP status mappings, and bilingual user-facing
 * messages while strictly redacting secrets from any internal detail string.
 */
final class AiServiceException extends RuntimeException
{
    public readonly string $errorCode;

    public readonly int $statusCode;

    public readonly ?int $upstreamStatus;

    public readonly ?int $retryAfterSeconds;

    /** @var array<string, mixed>|null */
    public readonly ?array $usage;

    /** @var array<string, mixed> */
    public readonly array $extra;

    /**
     * @param  array<string, mixed>|null  $usage
     * @param  array<string, mixed>  $extra
     */
    public function __construct(
        string $errorCode,
        string $message = '',
        ?int $statusCode = null,
        ?int $upstreamStatus = null,
        ?int $retryAfterSeconds = null,
        ?array $usage = null,
        array $extra = [],
    ) {
        $this->errorCode = $errorCode;
        $this->statusCode = $statusCode ?? self::mapErrorCodeToStatus($errorCode);
        $this->upstreamStatus = $upstreamStatus;
        $this->retryAfterSeconds = $retryAfterSeconds;
        $this->usage = $usage;
        $this->extra = $extra;

        parent::__construct(AiSecurity::redactSecrets($message !== '' ? $message : $errorCode, 260));
    }

    public static function mapErrorCodeToStatus(string $code): int
    {
        return match ($code) {
            'AI_UNAUTHORIZED' => 401,
            'AI_FORBIDDEN', 'PROVIDER_NOT_ELIGIBLE' => 403,
            'AI_INVALID_INPUT', 'AI_INPUT_TOO_LONG', 'AI_PROMPT_INJECTION_BLOCKED', 'AI_BAD_REQUEST' => 400,
            'AI_RATE_LIMITED', 'AI_UPSTREAM_RATE_LIMITED' => 429,
            'AI_TIMEOUT' => 504,
            'AI_TOOL_EXECUTION_ERROR', 'AI_INVALID_JSON', 'AI_SCHEMA_VALIDATION_FAILED' => 502,
            default => 503,
        };
    }

    public static function localizedMessage(string $code, string $locale = 'ar'): string
    {
        $lang = $locale === 'en' ? 'en' : 'ar';

        $messages = [
            'AI_NOT_CONFIGURED' => [
                'ar' => 'المساعد الذكي غير مُفعّل حالياً، يمكنك متابعة استخدام المنصة بشكل طبيعي.',
                'en' => 'The AI assistant is currently unavailable. You can continue using Dalilak normally.',
            ],
            'AI_UNAUTHORIZED' => [
                'ar' => 'يرجى تسجيل الدخول لاستخدام هذه الأداة الذكية.',
                'en' => 'Please sign in to use this AI tool.',
            ],
            'AI_FORBIDDEN' => [
                'ar' => 'لا تملك صلاحية تنفيذ هذا الإجراء الذكي على هذا العنصر.',
                'en' => 'You do not have permission to run this AI action on this item.',
            ],
            'PROVIDER_NOT_ELIGIBLE' => [
                'ar' => 'لا يمكنك إضافة خدمة حالياً. يرجى استكمال المتطلبات الإلزامية لتفعيل حساب مقدم الخدمة.',
                'en' => 'You cannot create a service yet. Please complete the mandatory provider readiness requirements first.',
            ],
            'AI_AUTH_ERROR' => [
                'ar' => 'المساعد الذكي غير متاح مؤقتاً في الوقت الحالي. يمكنك متابعة تصفح خدمات دليلك بشكل طبيعي أو المحاولة لاحقاً.',
                'en' => 'The AI assistant is temporarily unavailable right now. You can continue browsing Dalilak normally or try again shortly.',
            ],
            'AI_INSUFFICIENT_CREDITS' => [
                'ar' => 'المساعد الذكي غير متاح مؤقتاً في الوقت الحالي. يمكنك متابعة تصفح خدمات دليلك بشكل طبيعي أو المحاولة لاحقاً.',
                'en' => 'The AI assistant is temporarily unavailable right now. You can continue browsing Dalilak normally or try again shortly.',
            ],
            'AI_PROVIDER_FORBIDDEN' => [
                'ar' => 'المساعد الذكي غير متاح مؤقتاً في الوقت الحالي. يمكنك متابعة تصفح خدمات دليلك بشكل طبيعي أو المحاولة لاحقاً.',
                'en' => 'The AI assistant is temporarily unavailable right now. You can continue browsing Dalilak normally or try again shortly.',
            ],
            'AI_MODEL_NOT_FOUND' => [
                'ar' => 'المساعد الذكي غير متاح مؤقتاً في الوقت الحالي. يمكنك متابعة تصفح خدمات دليلك بشكل طبيعي أو المحاولة لاحقاً.',
                'en' => 'The AI assistant is temporarily unavailable right now. You can continue browsing Dalilak normally or try again shortly.',
            ],
            'AI_BAD_REQUEST' => [
                'ar' => 'تعذر معالجة طلبك حالياً. يرجى إعادة صياغة الرسالة والمحاولة مرة أخرى.',
                'en' => 'Could not process your request right now. Please rephrase and try again.',
            ],
            'AI_RATE_LIMITED' => [
                'ar' => 'لقد تجاوزت الحد المسموح للطلبات الذكية مؤقتاً. يرجى المحاولة بعد قليل.',
                'en' => 'You have temporarily reached the AI request limit. Please try again shortly.',
            ],
            'AI_BUDGET_EXCEEDED' => [
                'ar' => 'تم الوصول إلى الحد اليومي لاستخدام المساعد الذكي. يمكنك متابعة العمل يدوياً بشكل طبيعي.',
                'en' => 'The daily AI usage limit has been reached. You can continue manually without interruption.',
            ],
            'AI_INPUT_TOO_LONG' => [
                'ar' => 'النص المُدخل طويل جداً. يرجى اختصاره والمحاولة مرة أخرى.',
                'en' => 'Your text is too long. Please shorten it and try again.',
            ],
            'AI_INVALID_INPUT' => [
                'ar' => 'يرجى إدخال نص واضح ليتمكن المساعد الذكي من معالجته.',
                'en' => 'Please enter clear text so the AI assistant can process it.',
            ],
            'AI_PROMPT_INJECTION_BLOCKED' => [
                'ar' => 'تعذر معالجة هذا النص. يرجى صياغة طلبك بشكل مباشر وواضح حول الخدمة.',
                'en' => 'Could not process this text. Please phrase your request directly around the service.',
            ],
            'AI_TIMEOUT' => [
                'ar' => 'انتهت مهلة الطلب الذكي. يرجى المحاولة مرة أخرى.',
                'en' => 'The AI request timed out. Please try again.',
            ],
            'AI_NETWORK_ERROR' => [
                'ar' => 'حدث خطأ في الاتصال بالمساعد الذكي. يرجى المحاولة مجدداً.',
                'en' => 'Could not connect to the AI assistant. Please try again.',
            ],
            'AI_UPSTREAM_RATE_LIMITED' => [
                'ar' => 'المساعد الذكي مشغول حالياً بسبب ضغط الطلبات. يرجى المحاولة بعد لحظات.',
                'en' => 'The AI assistant is currently busy. Please try again in a moment.',
            ],
            'AI_UPSTREAM_ERROR' => [
                'ar' => 'تعذر إتمام الطلب الذكي حالياً. يمكنك المتابعة يدوياً أو إعادة المحاولة.',
                'en' => 'Unable to complete the AI request right now. You can continue manually or retry.',
            ],
            'AI_TOOL_EXECUTION_ERROR' => [
                'ar' => 'تعذر إتمام استعلام المساعد في المنصة حالياً بسبب خلل تقني مؤقت. يرجى إعادة المحاولة أو استخدام البحث التقليدي.',
                'en' => 'Unable to complete the marketplace lookup right now due to a temporary technical issue. Please try again or use classic search.',
            ],
            'AI_DATABASE_ERROR' => [
                'ar' => 'حدث خلل تقني مؤقت أثناء استعلام بيانات المنصة. يرجى المحاولة مرة أخرى بعد لحظات أو تصفح الخدمات مباشرة.',
                'en' => 'A temporary database error occurred while querying marketplace listings. Please retry shortly or browse services directly.',
            ],
            'AI_INVALID_JSON' => [
                'ar' => 'تعذر معالجة استجابة المساعد الذكي بشكل سليم. يرجى المحاولة مرة أخرى.',
                'en' => 'Could not process the AI response reliably. Please try again.',
            ],
            'AI_SCHEMA_VALIDATION_FAILED' => [
                'ar' => 'تعذر معالجة استجابة المساعد الذكي بشكل سليم. يرجى المحاولة مرة أخرى.',
                'en' => 'Could not validate the AI response cleanly. Please try again.',
            ],
        ];

        return $messages[$code][$lang] ?? $messages['AI_UPSTREAM_ERROR'][$lang];
    }
}
