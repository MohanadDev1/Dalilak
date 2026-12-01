import type { AiErrorCode } from "@/lib/ai/types";
import type { Locale } from "@/types";

export interface AiApiSuccess<T> {
  success: true;
  data: T;
}

export interface AiApiFailure {
  success: false;
  error: {
    code: AiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
}

export type AiApiResponse<T> = AiApiSuccess<T> | AiApiFailure;

const CLIENT_TIMEOUT_MS = 25_000;

/**
 * Client-side helper to invoke Dalilak's server-only `/api/ai/*` endpoints.
 * Never exposes or handles any API secrets; translates network/timeout failures
 * into clean localized messages.
 */
export async function postAiEndpoint<TResponse>(
  endpoint: string,
  payload: Record<string, unknown>,
  locale: Locale,
  signal?: AbortSignal,
): Promise<AiApiResponse<TResponse>> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: controller.signal,
    });

    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      return {
        success: false,
        error: {
          code: "AI_INVALID_JSON",
          message:
            locale === "ar"
              ? "تعذر قراءة استجابة المساعد الذكي. يرجى المحاولة مرة أخرى."
              : "Could not read the AI assistant response. Please try again.",
        },
      };
    }

    if (
      body &&
      typeof body === "object" &&
      "success" in body &&
      (body as { success: unknown }).success === true &&
      "data" in body
    ) {
      return body as AiApiSuccess<TResponse>;
    }

    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      (body as { error?: unknown }).error &&
      typeof (body as { error: { message?: unknown } }).error.message === "string"
    ) {
      const errObj = (
        body as {
          error: {
            code?: AiErrorCode;
            message: string;
            retryAfterSeconds?: number;
          };
        }
      ).error;
      return {
        success: false,
        error: {
          code: errObj.code ?? "AI_UPSTREAM_ERROR",
          message: errObj.message,
          retryAfterSeconds: errObj.retryAfterSeconds,
        },
      };
    }

    return {
      success: false,
      error: {
        code: response.status === 429 ? "AI_RATE_LIMITED" : "AI_UPSTREAM_ERROR",
        message:
          response.status === 429
            ? locale === "ar"
              ? "لقد تجاوزت الحد المسموح للطلبات الذكية مؤقتاً. يرجى المحاولة بعد قليل."
              : "You have temporarily reached the AI request limit. Please try again shortly."
            : locale === "ar"
              ? "تعذر إتمام الطلب الذكي حالياً. يمكنك المتابعة يدوياً."
              : "Unable to complete the AI request right now. You can continue manually.",
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAbort && signal?.aborted) {
      return {
        success: false,
        error: {
          code: "AI_TIMEOUT",
          message:
            locale === "ar" ? "تم إلغاء الطلب." : "Request cancelled.",
        },
      };
    }

    return {
      success: false,
      error: {
        code: isAbort ? "AI_TIMEOUT" : "AI_NETWORK_ERROR",
        message: isAbort
          ? locale === "ar"
            ? "انتهت مهلة الطلب الذكي. يرجى المحاولة مرة أخرى."
            : "The AI request timed out. Please try again."
          : locale === "ar"
            ? "حدث خطأ في الاتصال بالمساعد الذكي. تحقق من الإنترنت وحاول مجدداً."
            : "Connection error reaching the AI assistant. Please check your connection and retry.",
      },
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}
