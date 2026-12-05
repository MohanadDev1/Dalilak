import type { AiErrorCode } from "@/lib/ai/types";
import type { Locale } from "@/types";

export interface AiApiSuccess<T> {
  success: true;
  data: T;
}

export interface AiApiFailure {
  success: false;
  cancelled?: boolean;
  error: {
    code: AiErrorCode;
    message: string;
    retryAfterSeconds?: number;
  };
}

export type AiApiResponse<T> = AiApiSuccess<T> | AiApiFailure;

const CLIENT_TIMEOUT_MS = 45_000;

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
        cancelled: true,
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

export interface StreamStatusUpdate {
  phase: "thinking" | "searching";
  toolName?: string;
}

/**
 * Streams `/api/ai/customer/chat` NDJSON events for real-time phase transitions
 * (`thinking` -> `searching` ONLY during actual backend tool execution), while
 * remaining backward-compatible if a proxy or test mock returns plain JSON.
 */
export async function postStreamingCustomerChat<TResponse>(params: {
  payload: Record<string, unknown>;
  locale: Locale;
  signal?: AbortSignal;
  onStatus?: (status: StreamStatusUpdate) => void;
  onDelta?: (text: string) => void;
}): Promise<AiApiResponse<TResponse>> {
  const { payload, locale, signal, onStatus, onDelta } = params;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    const response = await fetch("/api/ai/customer/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ...payload, stream: true }),
      cache: "no-store",
      signal: controller.signal,
    });

    const contentType = (
      response.headers.get("content-type") ?? ""
    ).toLowerCase();

    // Standard JSON fallback (e.g. validation/rate-limit error before stream, or mocked JSON)
    if (!contentType.includes("application/x-ndjson") || !response.body) {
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
        typeof (body as { error: { message?: unknown } }).error.message ===
          "string"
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
          code:
            response.status === 429 ? "AI_RATE_LIMITED" : "AI_UPSTREAM_ERROR",
          message:
            locale === "ar"
              ? "تعذر إتمام الطلب الذكي حالياً. يرجى المحاولة مرة أخرى."
              : "Unable to complete the AI request right now. Please try again.",
        },
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalOutcome: AiApiResponse<TResponse> | null = null;

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const event = JSON.parse(trimmed) as {
          type?: string;
          phase?: "thinking" | "searching";
          toolName?: string;
          text?: string;
          success?: boolean;
          data?: TResponse;
          error?: {
            code?: AiErrorCode;
            message?: string;
            retryAfterSeconds?: number;
          };
        };

        if (
          event.type === "status" &&
          (event.phase === "thinking" || event.phase === "searching")
        ) {
          onStatus?.({ phase: event.phase, toolName: event.toolName });
        } else if (
          event.type === "delta" &&
          typeof event.text === "string" &&
          event.text.length > 0
        ) {
          onDelta?.(event.text);
        } else if (event.type === "done" && event.data) {
          finalOutcome = {
            success: true,
            data: event.data,
          };
        } else if (event.type === "error") {
          finalOutcome = {
            success: false,
            error: {
              code: event.error?.code ?? "AI_UPSTREAM_ERROR",
              message:
                event.error?.message ??
                (locale === "ar"
                  ? "تعذر إتمام الطلب الذكي حالياً."
                  : "Unable to complete the AI request right now."),
              retryAfterSeconds: event.error?.retryAfterSeconds,
            },
          };
        } else if (event.success === true && event.data) {
          finalOutcome = {
            success: true,
            data: event.data,
          };
        }
      } catch {
        // Ignore malformed intermediate chunk
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        handleLine(line);
        newlineIdx = buffer.indexOf("\n");
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      handleLine(buffer);
    }

    if (finalOutcome) {
      return finalOutcome;
    }

    return {
      success: false,
      error: {
        code: "AI_UPSTREAM_ERROR",
        message:
          locale === "ar"
            ? "انتهى الاتصال قبل اكتمال استجابة المساعد الذكي. يرجى إعادة المحاولة."
            : "Stream ended before the AI response completed. Please try again.",
      },
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    if (isAbort && signal?.aborted) {
      return {
        success: false,
        cancelled: true,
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
