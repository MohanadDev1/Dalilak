import type { NextRequest } from "next/server";

import { serviceDraftRequestSchema } from "@/features/ai/provider/schemas";
import { generateProviderServiceDraft } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";

export async function POST(request: NextRequest) {
  return handleProviderAiRoute({
    request,
    feature: "service_draft",
    schema: serviceDraftRequestSchema,
    requireProviderProfile: true,
    execute: (input, actor) => generateProviderServiceDraft(input, actor),
  });
}
