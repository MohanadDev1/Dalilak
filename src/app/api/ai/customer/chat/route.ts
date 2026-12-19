import { NextResponse, type NextRequest } from "next/server";

import { customerChatRequestSchema } from "@/features/ai/customer/schemas";
import { processCustomerAssistantTurn } from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import {
  buildAiErrorResponse,
  getLocalizedAiErrorMessage,
} from "@/features/ai/server/http-response";
import { proxyAiRequestToLaravel } from "@/features/ai/server/laravel-ai-proxy";
import { recordAiUsageLog } from "@/features/ai/server/usage-logger";
import {
  AiServiceError,
  buildAiRateLimitHeaders,
  checkAiFeatureRateLimit,
} from "@/lib/ai";
import { isLaravelR09AdapterEnabled } from "@/lib/env";
import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";
import type { Locale } from "@/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const originCheck = verifySameOriginJsonApiRequest(request);
  if (!originCheck.allowed) {
    return buildAiErrorResponse(
      new AiServiceError({
        code:
          originCheck.reason === "cross_origin_forbidden"
            ? "AI_FORBIDDEN"
            : "AI_INVALID_INPUT",
        message: "Cross-origin or non-JSON AI request blocked.",
      }),
      "ar",
    );
  }
  let rawBody: unknown = null;
  try {
    rawBody = await request.json();
  } catch {
    return buildAiErrorResponse(
      new AiServiceError({
        code: "AI_INVALID_INPUT",
        message: "Invalid JSON body.",
      }),
      "ar",
    );
  }

  const locale: Locale =
    rawBody &&
    typeof rawBody === "object" &&
    "locale" in rawBody &&
    (rawBody as { locale?: unknown }).locale === "en"
      ? "en"
      : "ar";

  if (isLaravelR09AdapterEnabled()) {
    const isStreaming = Boolean(
      rawBody &&
        typeof rawBody === "object" &&
        "stream" in rawBody &&
        (rawBody as { stream?: unknown }).stream === true,
    );
    return proxyAiRequestToLaravel({
      request,
      apiPath: "/api/v1/ai/customer/chat",
      method: "POST",
      body: rawBody,
      locale,
      isStreaming,
    });
  }

  let rateLimitHeaders: Record<string, string> = {};
  try {
    const actor = await resolveOptionalAiUser();

    const rateLimit = await checkAiFeatureRateLimit({
      feature: "customer_chat",
      userId: actor?.userId ?? null,
      headers: request.headers,
    });
    rateLimitHeaders = buildAiRateLimitHeaders(rateLimit);

    if (!rateLimit.allowed) {
      await recordAiUsageLog({
        userId: actor?.userId ?? null,
        actorScope: actor ? "customer" : "guest",
        feature: "customer_chat",
        status: "rate_limited",
        locale,
      });
      throw new AiServiceError({
        code: "AI_RATE_LIMITED",
        message: "Rate limit exceeded for AI Customer Assistant.",
        retryAfterSeconds: rateLimit.resetSeconds,
      });
    }

    const parsed = customerChatRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const hasTooBig = parsed.error.issues.some((i) => i.code === "too_big");
      throw new AiServiceError({
        code: hasTooBig ? "AI_INPUT_TOO_LONG" : "AI_INVALID_INPUT",
        message: "Invalid customer chat request.",
      });
    }

    // Real-time NDJSON event stream for live phase indicators ("thinking" -> "searching" ONLY during actual tool execution)
    if (parsed.data.stream) {
      const encoder = new TextEncoder();
      const streamAbort = new AbortController();
      const onRequestAbort = () => streamAbort.abort();
      if (request.signal.aborted) {
        streamAbort.abort();
      } else {
        request.signal.addEventListener("abort", onRequestAbort, { once: true });
      }

      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          const writeLine = (payload: Record<string, unknown>) => {
            try {
              controller.enqueue(
                encoder.encode(`${JSON.stringify(payload)}\n`),
              );
            } catch {
              // Client closed stream
            }
          };

          try {
            const result = await processCustomerAssistantTurn(
              parsed.data,
              actor,
              {
                signal: streamAbort.signal,
                onProgress: (ev) => {
                  writeLine({
                    type: "status",
                    phase: ev.phase,
                    ...(ev.toolName ? { toolName: ev.toolName } : {}),
                  });
                },
                onTokenDelta: (delta) => {
                  writeLine({
                    type: "delta",
                    text: delta,
                  });
                },
              },
            );

            writeLine({
              type: "done",
              success: true,
              data: result,
            });
          } catch (err) {
            const aiErr =
              err instanceof AiServiceError
                ? err
                : new AiServiceError({
                    code: "AI_UPSTREAM_ERROR",
                    message: "Unexpected AI error.",
                  });
            writeLine({
              type: "error",
              success: false,
              error: {
                code: aiErr.code,
                message: getLocalizedAiErrorMessage(aiErr.code, locale),
                ...(aiErr.retryAfterSeconds !== undefined
                  ? { retryAfterSeconds: aiErr.retryAfterSeconds }
                  : {}),
              },
            });
          } finally {
            request.signal.removeEventListener("abort", onRequestAbort);
            try {
              controller.close();
            } catch {
              // Already closed
            }
          }
        },
        cancel() {
          streamAbort.abort();
          request.signal.removeEventListener("abort", onRequestAbort);
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
          ...rateLimitHeaders,
        },
      });
    }

    const result = await processCustomerAssistantTurn(parsed.data, actor, {
      signal: request.signal,
    });

    return NextResponse.json(
      {
        success: true,
        data: result,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          ...rateLimitHeaders,
        },
      },
    );
  } catch (error) {
    return buildAiErrorResponse(error, locale, rateLimitHeaders);
  }
}
