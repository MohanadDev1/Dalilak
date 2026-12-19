import { NextRequest, NextResponse } from "next/server";

import {
  isLaravelApiConfigured,
  isLaravelR06AdapterEnabled,
  isLaravelRequestsAdapterEnabled,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";

export const dynamic = "force-dynamic";

function noStoreJson(body: unknown, status: number): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Next.js BFF Private Channel Auth Proxy (`POST /api/realtime/auth`, `F-040`).
 *
 * Bridges browser Laravel Echo / Pusher private channel authentication to Laravel
 * `POST /api/v1/broadcasting/auth` using ONLY the HttpOnly `dalilak_session` cookie.
 * Strictly enforces same-origin, active session, and zero Supabase fallback.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const originCheck = verifySameOriginJsonApiRequest(request, {
    requireJsonContentType: false,
  });
  if (!originCheck.allowed) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "CROSS_ORIGIN_FORBIDDEN",
          message: "Cross-origin realtime authentication is not permitted.",
        },
      },
      403,
    );
  }

  if (
    !isLaravelApiConfigured() ||
    (!isLaravelR06AdapterEnabled() && !isLaravelRequestsAdapterEnabled())
  ) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "REALTIME_DISABLED",
          message: "Laravel realtime broadcasting adapter is not enabled.",
        },
      },
      503,
    );
  }

  const token = await getLaravelSessionToken();
  if (!token) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Authentication is required.",
        },
      },
      401,
    );
  }

  let socketId = "";
  let channelName = "";

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  try {
    if (contentType.includes("application/json")) {
      const body = (await request.json()) as Record<string, unknown>;
      socketId = String(body.socket_id ?? body.socketId ?? "").trim();
      channelName = String(body.channel_name ?? body.channelName ?? "").trim();
    } else if (contentType.includes("application/x-www-form-urlencoded")) {
      const text = await request.text();
      const params = new URLSearchParams(text);
      socketId = (params.get("socket_id") ?? "").trim();
      channelName = (params.get("channel_name") ?? "").trim();
    } else {
      return noStoreJson(
        {
          success: false,
          error: {
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Unsupported Content-Type.",
          },
        },
        415,
      );
    }
  } catch {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid realtime authentication payload.",
        },
      },
      422,
    );
  }

  if (!socketId || !channelName) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "socket_id and channel_name are required.",
        },
      },
      422,
    );
  }

  const upstream = await laravelFetch<{ auth: string }>(
    "/api/v1/broadcasting/auth",
    {
      method: "POST",
      bearerToken: token,
      body: {
        socket_id: socketId,
        channel_name: channelName,
      },
    },
  );

  if (!upstream.ok) {
    return noStoreJson(
      {
        success: false,
        error: {
          code: upstream.error.code,
          message: upstream.error.message,
        },
      },
      upstream.status >= 400 && upstream.status < 600 ? upstream.status : 403,
    );
  }

  return noStoreJson(
    {
      auth: upstream.data.auth,
    },
    200,
  );
}
