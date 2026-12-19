import { NextResponse, type NextRequest } from "next/server";

import { listUserCustomerConversations } from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { proxyAiRequestToLaravel } from "@/features/ai/server/laravel-ai-proxy";
import { AiServiceError } from "@/lib/ai";
import { isLaravelR09AdapterEnabled } from "@/lib/env";

export async function GET(request: NextRequest) {
  if (isLaravelR09AdapterEnabled()) {
    return proxyAiRequestToLaravel({
      request,
      apiPath: "/api/v1/ai/customer/conversations",
      method: "GET",
    });
  }
  try {
    const actor = await resolveOptionalAiUser();
    if (!actor) {
      throw new AiServiceError({
        code: "AI_UNAUTHORIZED",
        message: "Sign in to view your saved AI conversations.",
        statusCode: 401,
      });
    }

    const conversations = await listUserCustomerConversations(actor.userId);
    return NextResponse.json(
      { success: true, data: { conversations } },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return buildAiErrorResponse(error, "ar");
  }
}
