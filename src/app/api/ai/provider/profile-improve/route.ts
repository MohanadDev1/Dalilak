import type { NextRequest } from "next/server";

import { profileImproveRequestSchema } from "@/features/ai/provider/schemas";
import { improveProviderProfileContent } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";

export async function POST(request: NextRequest) {
  return handleProviderAiRoute({
    request,
    feature: "profile_improve",
    schema: profileImproveRequestSchema,
    // Providers activating their profile for the first time may not have a row yet
    requireProviderProfile: false,
    execute: (input, actor) => improveProviderProfileContent(input, actor),
  });
}
