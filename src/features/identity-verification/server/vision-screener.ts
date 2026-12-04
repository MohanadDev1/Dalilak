import "server-only";

import { AiServiceError, callStructuredAi } from "@/lib/ai/client";
import type { AiMessageContentPart, AiUsageMetrics } from "@/lib/ai/types";
import type { IdentityScreeningEnvConfig } from "@/lib/env";
import type {
  AllowedIdentityMimeType,
  IdentityDocumentSide,
  IdentityDocumentType,
} from "../constants";
import { externalAiScreeningOutputSchema } from "../schemas";
import type { IdentityScreeningReport } from "../types";
import {
  IDENTITY_VISION_SYSTEM_PROMPT,
  buildExternalVisionScreeningPromptText,
  evaluateExternalIdentityAiGate,
  mergeAndValidateExternalAiOutput,
} from "../lib/screening-logic";

export interface ExternalVisionImagePayload {
  side: IdentityDocumentSide;
  mimeType: AllowedIdentityMimeType;
  bytes: Uint8Array;
}

export type ExternalVisionScreeningResult =
  | {
      ok: true;
      report: IdentityScreeningReport;
      usage: AiUsageMetrics;
    }
  | {
      ok: false;
      retryable: boolean;
      errorCode: string;
      safeErrorMessage: string;
    };

/**
 * Privacy-gated external vision AI document screener.
 *
 * SECURITY GUARANTEES:
 * - Refuses to transmit any image bytes unless ALL feature flags, privacy approval,
 *   ZDR routing (on OpenRouter), vision-model check, and API key gates pass.
 * - Sends `provider: { data_collection: "deny", zdr: true }` on OpenRouter.
 * - Never logs image bytes, base64 data URLs, or extracted PII.
 * - Strictly validates JSON output against Zod schema and never auto-rejects.
 */
export async function runGatedExternalVisionScreening(params: {
  envConfig: IdentityScreeningEnvConfig;
  policyExternalAiEnabled: boolean | null;
  documentType: IdentityDocumentType;
  providerDisplayName: string;
  accountFullName: string;
  images: readonly ExternalVisionImagePayload[];
  localReport: IdentityScreeningReport;
}): Promise<ExternalVisionScreeningResult> {
  const gate = evaluateExternalIdentityAiGate(
    params.envConfig,
    params.policyExternalAiEnabled,
  );
  if (!gate.allowed) {
    return {
      ok: false,
      retryable: false,
      errorCode: gate.blockReason ?? "EXTERNAL_AI_BLOCKED",
      safeErrorMessage: "External AI identity screening is disabled by policy.",
    };
  }

  const contentParts: AiMessageContentPart[] = [
    {
      type: "text",
      text: buildExternalVisionScreeningPromptText({
        documentType: params.documentType,
        providerDisplayName: params.providerDisplayName,
        accountFullName: params.accountFullName,
        sidesProvided: params.images.map((img) => img.side),
      }),
    },
  ];

  for (const img of params.images) {
    const base64 = Buffer.from(img.bytes).toString("base64");
    contentParts.push({
      type: "image_url",
      image_url: {
        url: `data:${img.mimeType};base64,${base64}`,
        detail: "low",
      },
    });
  }

  try {
    const completion = await callStructuredAi(
      {
        feature: "identity_document_screening",
        messages: [
          { role: "system", content: IDENTITY_VISION_SYSTEM_PROMPT },
          { role: "user", content: "", contentParts },
        ],
        temperature: 0.1,
        maxTokens: 900,
        timeoutMs: params.envConfig.timeoutMs,
        modelOverride: params.envConfig.visionModel,
        baseUrlOverride: params.envConfig.baseUrl,
        apiKeyOverride: params.envConfig.apiKey ?? undefined,
        privacyRouting: {
          dataCollection: "deny",
          zdr: params.envConfig.zdrRequired,
        },
      },
      externalAiScreeningOutputSchema,
    );

    const merged = mergeAndValidateExternalAiOutput({
      rawExternalOutput: completion.data,
      localReport: params.localReport,
      modelIdentifier: completion.usage.model,
    });

    if (!merged) {
      return {
        ok: false,
        retryable: false,
        errorCode: "AI_SCHEMA_VALIDATION_FAILED",
        safeErrorMessage:
          "External vision model response failed strict schema validation.",
      };
    }

    return {
      ok: true,
      report: merged,
      usage: completion.usage,
    };
  } catch (err) {
    if (err instanceof AiServiceError) {
      const retryable =
        err.code === "AI_TIMEOUT" ||
        err.code === "AI_NETWORK_ERROR" ||
        err.code === "AI_UPSTREAM_RATE_LIMITED" ||
        err.code === "AI_UPSTREAM_ERROR";

      return {
        ok: false,
        retryable,
        errorCode: err.code,
        safeErrorMessage: `External vision screening error (${err.code}).`,
      };
    }

    return {
      ok: false,
      retryable: true,
      errorCode: "AI_UPSTREAM_ERROR",
      safeErrorMessage: "Unexpected external vision screening failure.",
    };
  }
}
