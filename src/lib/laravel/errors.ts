import { isSafeUserMessage } from "@/lib/errors/classify-error";
import type {
  LaravelApiError,
  LaravelFieldErrors,
  LaravelLocale,
} from "./types";

const MAX_FIELD_ERROR_KEYS = 30;
const MAX_FIELD_ERROR_MESSAGES = 5;

const FALLBACK_MESSAGES: Record<
  LaravelLocale,
  Record<string, string>
> = {
  ar: {
    LARAVEL_API_NOT_CONFIGURED: "الخدمة الخلفية غير مهيأة في هذه البيئة.",
    TIMEOUT: "استغرق الاتصال بالخدمة وقتًا أطول من المعتاد. يرجى المحاولة مرة أخرى.",
    UPSTREAM_UNAVAILABLE: "تعذر الاتصال بالخدمة الخلفية حاليًا. يرجى المحاولة لاحقًا.",
    INVALID_UPSTREAM_RESPONSE: "وردت استجابة غير صالحة من الخدمة الخلفية.",
    BAD_REQUEST: "طلب غير صالح.",
    UNAUTHORIZED: "انتهت صلاحية الجلسة أو يجب تسجيل الدخول للمتابعة.",
    FORBIDDEN: "ليس لديك الصلاحية لتنفيذ هذا الإجراء.",
    CROSS_ORIGIN_FORBIDDEN: "مصدر الطلب غير مسموح به.",
    NOT_FOUND: "تعذر العثور على المورد المطلوب.",
    METHOD_NOT_ALLOWED: "طريقة الطلب غير مسموح بها.",
    PAYLOAD_TOO_LARGE: "حجم بيانات الطلب يتجاوز الحد المسموح به.",
    UNSUPPORTED_MEDIA_TYPE: "نوع المحتوى غير مدعوم.",
    VALIDATION_ERROR: "يرجى مراجعة البيانات المدخلة والتأكد من صحتها.",
    RATE_LIMITED: "طلبات كثيرة جدًا. يرجى المحاولة مرة أخرى لاحقًا.",
    SERVICE_UNAVAILABLE: "الخدمة غير متاحة مؤقتًا. يرجى المحاولة لاحقًا.",
    SERVER_ERROR: "واجهت الخدمة مشكلة مؤقتة. يرجى المحاولة مرة أخرى.",
  },
  en: {
    LARAVEL_API_NOT_CONFIGURED: "Backend API is not configured in this environment.",
    TIMEOUT: "The backend request timed out. Please try again.",
    UPSTREAM_UNAVAILABLE: "Unable to reach the backend service right now. Please try again shortly.",
    INVALID_UPSTREAM_RESPONSE: "Received an invalid response from the backend service.",
    BAD_REQUEST: "Invalid request.",
    UNAUTHORIZED: "Authentication is required or your session has expired.",
    FORBIDDEN: "You do not have permission to perform this action.",
    CROSS_ORIGIN_FORBIDDEN: "Request origin is not permitted.",
    NOT_FOUND: "The requested resource could not be found.",
    METHOD_NOT_ALLOWED: "Request method is not allowed.",
    PAYLOAD_TOO_LARGE: "Request payload exceeds the allowed size limit.",
    UNSUPPORTED_MEDIA_TYPE: "Unsupported media type.",
    VALIDATION_ERROR: "Please review the entered details and try again.",
    RATE_LIMITED: "Too many requests. Please try again later.",
    SERVICE_UNAVAILABLE: "Service is temporarily unavailable. Please try again later.",
    SERVER_ERROR: "The service encountered a temporary issue. Please try again shortly.",
  },
};

export function mapStatusToErrorCode(status: number): string {
  switch (status) {
    case 400:
      return "BAD_REQUEST";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 405:
      return "METHOD_NOT_ALLOWED";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 422:
      return "VALIDATION_ERROR";
    case 429:
      return "RATE_LIMITED";
    case 503:
      return "SERVICE_UNAVAILABLE";
    case 504:
      return "TIMEOUT";
    default:
      return status >= 500 ? "SERVER_ERROR" : `HTTP_${status}`;
  }
}

export function getLocalizedLaravelErrorMessage(
  code: string,
  status: number,
  locale: LaravelLocale,
): string {
  const table = FALLBACK_MESSAGES[locale];
  return (
    table[code] ??
    table[mapStatusToErrorCode(status)] ??
    table.SERVER_ERROR ??
    "The request could not be completed."
  );
}

/**
 * Sanitizes Laravel 422 `fieldErrors` (or Laravel default `errors` maps),
 * ensuring only safe, user-facing localized messages pass through to callers.
 */
export function sanitizeLaravelFieldErrors(
  raw: unknown,
  locale: LaravelLocale,
): LaravelFieldErrors | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }

  const fallbackFieldMessage =
    locale === "en" ? "Invalid value." : "قيمة غير صالحة.";
  const result: LaravelFieldErrors = {};
  let keyCount = 0;

  for (const [rawKey, rawVal] of Object.entries(raw as Record<string, unknown>)) {
    if (keyCount >= MAX_FIELD_ERROR_KEYS) break;
    const key = rawKey.trim().slice(0, 80);
    if (!key || !/^[A-Za-z0-9_.-]+$/.test(key)) continue;

    const messages: string[] = [];
    if (Array.isArray(rawVal)) {
      for (const item of rawVal) {
        if (messages.length >= MAX_FIELD_ERROR_MESSAGES) break;
        if (typeof item === "string") {
          messages.push(
            isSafeUserMessage(item) ? item.trim() : fallbackFieldMessage,
          );
        }
      }
    } else if (typeof rawVal === "string") {
      messages.push(
        isSafeUserMessage(rawVal) ? rawVal.trim() : fallbackFieldMessage,
      );
    }

    if (messages.length > 0) {
      result[key] = messages;
      keyCount += 1;
    }
  }

  return keyCount > 0 ? result : undefined;
}

export function normalizeUpstreamErrorEnvelope(params: {
  status: number;
  payload: unknown;
  locale: LaravelLocale;
  requestId: string;
  retryAfterSeconds?: number;
}): LaravelApiError {
  const { status, payload, locale, requestId, retryAfterSeconds } = params;
  const record =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;

  const errorObj =
    record?.error && typeof record.error === "object" && !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : null;

  const rawCode =
    typeof errorObj?.code === "string" && /^[A-Z0-9_]{2,64}$/.test(errorObj.code)
      ? errorObj.code
      : mapStatusToErrorCode(status);

  const candidateMessage =
    typeof errorObj?.message === "string"
      ? errorObj.message
      : typeof record?.message === "string"
        ? record.message
        : null;

  const message =
    candidateMessage && isSafeUserMessage(candidateMessage)
      ? candidateMessage.trim()
      : getLocalizedLaravelErrorMessage(rawCode, status, locale);

  const fieldErrors = sanitizeLaravelFieldErrors(
    errorObj?.fieldErrors ?? record?.errors,
    locale,
  );

  return {
    code: rawCode,
    message,
    status,
    requestId,
    ...(fieldErrors ? { fieldErrors } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}
