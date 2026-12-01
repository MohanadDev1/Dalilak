import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import {
  deleteOwnedCustomerConversation,
  getOwnedCustomerConversationDetail,
} from "@/features/ai/customer/service";
import { resolveOptionalAiUser } from "@/features/ai/server/auth-guard";
import { buildAiErrorResponse } from "@/features/ai/server/http-response";
import { AiServiceError } from "@/lib/ai";

const uuidParamSchema = z.string().uuid();

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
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
