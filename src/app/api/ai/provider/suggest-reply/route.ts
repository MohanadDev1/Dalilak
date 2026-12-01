import type { NextRequest } from "next/server";

import { replySuggestRequestSchema } from "@/features/ai/provider/schemas";
import { suggestProviderCustomerReply } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";

export async function POST(request: NextRequest) {
  return handleProviderAiRoute({
    request,
    feature: "reply_suggest",
    schema: replySuggestRequestSchema,
    requireProviderProfile: true,
    execute: (input, actor) => suggestProviderCustomerReply(input, actor),
  });
}
