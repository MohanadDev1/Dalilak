import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  deleteOwnedCustomerConversation,
  getOwnedCustomerConversationDetail,
} from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { proxyAiRequestToLaravel } from "@/features/ai/server/laravel-ai-proxy";
import { AiServiceError } from "@/lib/ai";
import { isLaravelR09AdapterEnabled } from "@/lib/env";

const uuidParamSchema = z.string().uuid();

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (isLaravelR09AdapterEnabled()) {
    const { id } = await context.params;
    return proxyAiRequestToLaravel({
      request,
      apiPath: `/api/v1/ai/customer/conversations/${encodeURIComponent(id)}`,
      method: "GET",
    });
  }
  try {
    const actor = await resolveOptionalAiUser();
    if (!actor) {
      throw new AiServiceError({
        code: "AI_UNAUTHORIZED",
        message: "Authentication required.",
        statusCode: 401,
      });
    }

    const { id } = await context.params;
    if (!uuidParamSchema.safeParse(id).success) {
      throw new AiServiceError({
        code: "AI_INVALID_INPUT",
        message: "Invalid conversation ID.",
      });
    }

    const detail = await getOwnedCustomerConversationDetail(actor.userId, id);
    if (!detail) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "AI_FORBIDDEN", message: "Conversation not found." },
        },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    return NextResponse.json(
      { success: true, data: detail },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return buildAiErrorResponse(error, "ar");
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  if (isLaravelR09AdapterEnabled()) {
    const { id } = await context.params;
    return proxyAiRequestToLaravel({
      request,
      apiPath: `/api/v1/ai/customer/conversations/${encodeURIComponent(id)}`,
      method: "DELETE",
    });
  }
  try {
    const actor = await resolveOptionalAiUser();
    if (!actor) {
      throw new AiServiceError({
        code: "AI_UNAUTHORIZED",
        message: "Authentication required.",
        statusCode: 401,
      });
    }

    const { id } = await context.params;
    if (!uuidParamSchema.safeParse(id).success) {
      throw new AiServiceError({
        code: "AI_INVALID_INPUT",
        message: "Invalid conversation ID.",
      });
    }

    const deleted = await deleteOwnedCustomerConversation(actor.userId, id);
    return NextResponse.json(
      { success: true, data: { deleted } },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return buildAiErrorResponse(error, "ar");
  }
}
