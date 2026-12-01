import { NextResponse } from "next/server";

import { listUserCustomerConversations } from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { AiServiceError } from "@/lib/ai";

export async function GET() {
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
