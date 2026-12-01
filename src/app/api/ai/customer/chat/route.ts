import { NextResponse, type NextRequest } from "next/server";

import { customerChatRequestSchema } from "@/features/ai/customer/schemas";
import { processCustomerAssistantTurn } from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { recordAiUsageLog } from "@/features/ai/server/usage-logger";
import {
  AiServiceError,
  buildAiRateLimitHeaders,
  checkAiFeatureRateLimit,
} from "@/lib/ai";
import type { Locale } from "@/types";

export async function POST(request: NextRequest) {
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

    const result = await processCustomerAssistantTurn(parsed.data, actor);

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
