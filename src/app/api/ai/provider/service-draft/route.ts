import { NextResponse, type NextRequest } from "next/server";

import { serviceDraftRequestSchema } from "@/features/ai/provider/schemas";
import { generateProviderServiceDraft } from "@/features/ai/provider/service";
import { handleProviderAiRoute } from "@/features/ai/server/provider-route-helper";
import { getCurrentAuthUser } from "@/features/authentication/queries";
import { getAuthoritativeProviderReadinessForUser } from "@/features/providers/server/readiness-server";
import { isLaravelR09AdapterEnabled, isSupabaseConfigured } from "@/lib/env";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
} as const;

export async function POST(request: NextRequest) {
  if (!isLaravelR09AdapterEnabled() && isSupabaseConfigured()) {
    const user = await getCurrentAuthUser();
    if (user) {
      const readiness = await getAuthoritativeProviderReadinessForUser(user.id);
      if (!readiness.canCreateService) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "PROVIDER_NOT_ELIGIBLE",
              message:
                "لا يمكنك إضافة خدمة حالياً. يرجى استكمال المتطلبات الإلزامية لتفعيل حساب مقدم الخدمة.",
              blockingReasons: readiness.blockingReasons,
            },
          },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }
    }
  }

  return handleProviderAiRoute({
    request,
    feature: "service_draft",
    schema: serviceDraftRequestSchema,
    requireProviderProfile: true,
    execute: (input, actor) => generateProviderServiceDraft(input, actor),
  });
}
