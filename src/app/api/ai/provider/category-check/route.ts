import type { NextRequest } from "next/server";

import { categoryCheckRequestSchema } from "@/features/ai/provider/schemas";
import { checkProviderServiceCategoryMismatch } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";

export async function POST(request: NextRequest) {
  return handleProviderAiRoute({
    request,
    feature: "category_check",
    schema: categoryCheckRequestSchema,
    requireProviderProfile: true,
    execute: (input, actor) => checkProviderServiceCategoryMismatch(input, actor),
  });
}
