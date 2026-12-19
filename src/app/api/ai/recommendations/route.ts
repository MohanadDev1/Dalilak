import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { executeAiRecommendations } from "@/features/ai/recommendations/queries";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { proxyAiRequestToLaravel } from "@/features/ai/server/laravel-ai-proxy";
import { recordAiUsageLog } from "@/features/ai/server/usage-logger";
import {
  AiServiceError,
  buildAiRateLimitHeaders,
  checkAiFeatureRateLimit,
  detectPromptInjection,
  sanitizeAiUserInput,
} from "@/lib/ai";
import { isLaravelR09AdapterEnabled } from "@/lib/env";
import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";
import type { Locale } from "@/types";

const recommendationsRequestSchema = z.object({
  locale: z.enum(["ar", "en"]).default("ar"),
  queryText: z.string().trim().max(300).default(""),
  categorySlug: z.string().trim().max(120).nullable().optional(),
  subcategorySlug: z.string().trim().max(120).nullable().optional(),
  keywords: z.array(z.string().trim().max(60)).max(10).optional(),
  deliveryType: z.enum(["in_person", "remote", "both"]).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  area: z.string().trim().max(100).nullable().optional(),
  maxBudget: z.number().min(0).max(999_999_999).nullable().optional(),
  currencyCode: z.enum(["YER", "USD", "SAR"]).nullable().optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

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
        message: "Invalid JSON payload.",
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
    return proxyAiRequestToLaravel({
      request,
      apiPath: "/api/v1/ai/recommendations",
      method: "POST",
      body: rawBody,
      locale,
    });
  }

  let rateLimitHeaders: Record<string, string> = {};
  try {
    const actor = await resolveOptionalAiUser();

    const rateLimit = await checkAiFeatureRateLimit({
      feature: "recommendation_rerank",
      userId: actor?.userId ?? null,
      headers: request.headers,
    });
    rateLimitHeaders = buildAiRateLimitHeaders(rateLimit);

    if (!rateLimit.allowed) {
      throw new AiServiceError({
        code: "AI_RATE_LIMITED",
        message: "Rate limit exceeded for recommendations.",
        retryAfterSeconds: rateLimit.resetSeconds,
      });
    }

    const parsed = recommendationsRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new AiServiceError({
        code: "AI_INVALID_INPUT",
        message: "Invalid recommendation query parameters.",
      });
    }

    const cleanQuery = sanitizeAiUserInput(parsed.data.queryText, 300);
    if (detectPromptInjection(cleanQuery).flagged) {
      throw new AiServiceError({
        code: "AI_PROMPT_INJECTION_BLOCKED",
        message: "Unsafe input detected.",
      });
    }

    const result = await executeAiRecommendations({
      criteria: {
        ...parsed.data,
        queryText: cleanQuery,
      },
      locale: parsed.data.locale,
    });

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope: actor ? "customer" : "guest",
      feature: "recommendation_rerank",
      status: "success",
      locale: parsed.data.locale,
      metadata: {
        matchStatus: result.matchStatus,
        returnedCount: result.items.length,
      },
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
