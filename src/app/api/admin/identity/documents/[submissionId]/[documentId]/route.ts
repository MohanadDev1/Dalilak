import { NextResponse, type NextRequest } from "next/server";

import {
  ADMIN_PERMISSIONS,
  requireAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  IDENTITY_DOCUMENTS_BUCKET,
  IDENTITY_PREVIEW_RATE_LIMIT,
} from "@/features/identity-verification/constants";
import { identityUuidSchema } from "@/features/identity-verification/schemas";
import {
  getLaravelApiConfig,
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PRIVATE_NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; sandbox",
} as const;

/**
 * Authorized server-side private identity document preview endpoint.
 *
 * Security Guarantees:
 * - Strictly requires active administrator with explicit `identity:review` permission.
 * - Verifies submission/document binding AND logs an immutable `document_previewed`
 *   audit event BEFORE reading any bytes from private storage.
 * - Streams raw sanitized image bytes directly with strict `no-store` / `private`,
 *   `Cross-Origin-Resource-Policy: same-origin`, and `Content-Security-Policy: default-src 'none'; sandbox`.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ submissionId: string; documentId: string }> },
) {
  const { submissionId, documentId } = await context.params;
  const parsedSubId = identityUuidSchema.safeParse(submissionId);
  const parsedDocId = identityUuidSchema.safeParse(documentId);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: PRIVATE_NO_CACHE_HEADERS },
      );
    }

    if (!parsedSubId.success || !parsedDocId.success) {
      return NextResponse.json(
        { error: "Invalid identifier." },
        { status: 400, headers: PRIVATE_NO_CACHE_HEADERS },
      );
    }

    const cfg = getLaravelApiConfig();
    if (!cfg.baseUrl) {
      return NextResponse.json(
        { error: "Service unavailable." },
        { status: 503, headers: PRIVATE_NO_CACHE_HEADERS },
      );
    }

    try {
      const upstream = await fetch(
        `${cfg.baseUrl}/api/v1/admin/identity/submissions/${parsedSubId.data}/documents/${parsedDocId.data}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "image/*, application/json",
          },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(cfg.timeoutMs),
        },
      );

      if (!upstream.ok) {
        const status =
          upstream.status === 401 ||
          upstream.status === 403 ||
          upstream.status === 404 ||
          upstream.status === 410 ||
          upstream.status === 429
            ? upstream.status
            : 502;
        return NextResponse.json(
          {
            error:
              status === 410
                ? "Documents purged."
                : status === 403
                  ? "Forbidden"
                  : status === 401
                    ? "Unauthorized"
                    : "Document unavailable.",
          },
          { status, headers: PRIVATE_NO_CACHE_HEADERS },
        );
      }

      const rawMime = (upstream.headers.get("content-type") ?? "").toLowerCase();
      const mimeType = rawMime.startsWith("image/png")
        ? "image/png"
        : rawMime.startsWith("image/webp")
          ? "image/webp"
          : "image/jpeg";
      const arrayBuffer = await upstream.arrayBuffer();

      return new NextResponse(arrayBuffer, {
        status: 200,
        headers: {
          ...PRIVATE_NO_CACHE_HEADERS,
          "Content-Type": mimeType,
          "Content-Length": String(arrayBuffer.byteLength),
          "Content-Disposition": "inline",
          "Cross-Origin-Resource-Policy": "same-origin",
        },
      });
    } catch {
      return NextResponse.json(
        { error: "Unable to load document." },
        { status: 503, headers: PRIVATE_NO_CACHE_HEADERS },
      );
    }
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "Service unavailable." },
      { status: 503, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  const permCheck = await requireAdminPermission(
    ADMIN_PERMISSIONS.IDENTITY_REVIEW,
    "ar",
  );
  if (!permCheck.ok) {
    return NextResponse.json(
      { error: permCheck.code === "UNAUTHORIZED" ? "Unauthorized" : "Forbidden" },
      {
        status: permCheck.code === "UNAUTHORIZED" ? 401 : 403,
        headers: PRIVATE_NO_CACHE_HEADERS,
      },
    );
  }

  const rateCheck = await checkRateLimit({
    key: `identity-preview:${permCheck.admin.userId}`,
    limit: IDENTITY_PREVIEW_RATE_LIMIT.limit,
    windowSeconds: IDENTITY_PREVIEW_RATE_LIMIT.windowSeconds,
  });
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "Too many preview requests." },
      { status: 429, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  if (!parsedSubId.success || !parsedDocId.success) {
    return NextResponse.json(
      { error: "Invalid identifier." },
      { status: 400, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: resolved, error: rpcErr } = await supabase.rpc(
    "admin_record_identity_document_preview",
    {
      p_submission_id: parsedSubId.data,
      p_document_id: parsedDocId.data,
    },
  );

  if (rpcErr || !resolved || typeof resolved !== "object") {
    const msg = String(rpcErr?.message ?? "").toUpperCase();
    const status = msg.includes("FORBIDDEN")
      ? 403
      : msg.includes("DOCUMENTS_PURGED")
        ? 410
        : 404;
    return NextResponse.json(
      { error: "Document unavailable." },
      { status, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  const record = resolved as Record<string, unknown>;
  const storagePath =
    typeof record.storage_path === "string" ? record.storage_path : "";
  const mimeType =
    record.mime_type === "image/png" || record.mime_type === "image/webp"
      ? record.mime_type
      : "image/jpeg";

  if (!storagePath || storagePath.includes("..")) {
    return NextResponse.json(
      { error: "Document unavailable." },
      { status: 404, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  const storageClient = isSupabaseAdminConfigured()
    ? createSupabaseAdminClient()
    : supabase;
  const { data: blob, error: dlErr } = await storageClient.storage
    .from(IDENTITY_DOCUMENTS_BUCKET)
    .download(storagePath);

  if (dlErr || !blob) {
    return NextResponse.json(
      { error: "Unable to load document." },
      { status: 404, headers: PRIVATE_NO_CACHE_HEADERS },
    );
  }

  const arrayBuffer = await blob.arrayBuffer();

  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      ...PRIVATE_NO_CACHE_HEADERS,
      "Content-Type": mimeType,
      "Content-Length": String(arrayBuffer.byteLength),
      "Content-Disposition": "inline",
      "Cross-Origin-Resource-Policy": "same-origin",
    },
  });
}
