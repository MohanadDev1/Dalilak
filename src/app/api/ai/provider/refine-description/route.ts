import type { NextRequest } from "next/server";

import { descriptionRefineRequestSchema } from "@/features/ai/provider/schemas";
import { refineProviderServiceDescription } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";

export async function POST(request: NextRequest) {
  return handleProviderAiRoute({
    request,
    feature: "description_refine",
    schema: descriptionRefineRequestSchema,
    // Allow authenticated active users drafting their initial provider bio/onboarding before saving profile row
    requireProviderProfile: false,
    execute: (input, actor) => refineProviderServiceDescription(input, actor),
  });
}
