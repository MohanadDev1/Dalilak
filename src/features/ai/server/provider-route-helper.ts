import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import type { ZodType, ZodTypeDef } from "zod";

import {
  AiServiceError,
  buildAiRateLimitHeaders,
  checkAiFeatureRateLimit,
  type AiFeatureName,
} from "@/lib/ai";
import { isLaravelR09AdapterEnabled } from "@/lib/env";
import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";
import type { Locale } from "@/types";
import {
  requireAuthenticatedProviderAiActor,
  type AuthenticatedAiActor,
} from "./auth-guard";
import { buildAiErrorResponse } from "./http-response";
import { proxyAiRequestToLaravel } from "./laravel-ai-proxy";
import { recordAiUsageLog } from "./usage-logger";

const PROVIDER_AI_LARAVEL_PATHS: Partial<Record<AiFeatureName, string>> = {
  service_draft: "/api/v1/ai/provider/service-draft",
  category_check: "/api/v1/ai/provider/category-check",
  description_refine: "/api/v1/ai/provider/refine-description",
  profile_improve: "/api/v1/ai/provider/profile-improve",
  reply_suggest: "/api/v1/ai/provider/suggest-reply",
};

function resolveRequestLocale(rawBody: unknown): Locale {
  if (
    rawBody &&
    typeof rawBody === "object" &&
    "locale" in rawBody &&
    (rawBody as { locale?: unknown }).locale === "en"
  ) {
    return "en";
  }
  return "ar";
}

export async function handleProviderAiRoute<TInput, TResult>(params: {
  request: NextRequest;
  feature: AiFeatureName;
  schema: ZodType<TInput, ZodTypeDef, unknown>;
  requireProviderProfile?: boolean;
  execute: (input: TInput, actor: AuthenticatedAiActor) => Promise<TResult>;
}): Promise<NextResponse> {
  const originCheck = verifySameOriginJsonApiRequest(params.request);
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
    rawBody = await params.request.json();
  } catch {
    return buildAiErrorResponse(
      new AiServiceError({
        code: "AI_INVALID_INPUT",
        message: "Invalid JSON request body.",
      }),
      "ar",
    );
  }

  const locale = resolveRequestLocale(rawBody);

  if (isLaravelR09AdapterEnabled()) {
    const laravelPath = PROVIDER_AI_LARAVEL_PATHS[params.feature];
    if (laravelPath) {
      return (await proxyAiRequestToLaravel({
        request: params.request,
        apiPath: laravelPath,
        method: "POST",
        body: rawBody,
        locale,
      })) as NextResponse;
    }
  }

  let rateLimitHeaders: Record<string, string> = {};
  try {
    const actor = await requireAuthenticatedProviderAiActor({
      requireProviderProfile: params.requireProviderProfile,
    });

    const rateLimit = await checkAiFeatureRateLimit({
      feature: params.feature,
      userId: actor.userId,
      headers: params.request.headers,
    });
    rateLimitHeaders = buildAiRateLimitHeaders(rateLimit);

    if (!rateLimit.allowed) {
      await recordAiUsageLog({
        userId: actor.userId,
        actorScope: "provider",
        feature: params.feature,
        status: "rate_limited",
        locale,
      });
      throw new AiServiceError({
        code: "AI_RATE_LIMITED",
        message: "Rate limit exceeded for AI Provider Assistant.",
        retryAfterSeconds: rateLimit.resetSeconds,
      });
    }

    const parsed = params.schema.safeParse(rawBody);
    if (!parsed.success) {
      const hasTooBig = parsed.error.issues.some(
        (issue) => issue.code === "too_big",
      );
      throw new AiServiceError({
        code: hasTooBig ? "AI_INPUT_TOO_LONG" : "AI_INVALID_INPUT",
        message: "Invalid provider assistant request parameters.",
      });
    }

    const result = await params.execute(parsed.data, actor);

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
