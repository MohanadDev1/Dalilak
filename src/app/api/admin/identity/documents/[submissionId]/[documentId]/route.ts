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
import { isSupabaseConfigured } from "@/lib/env";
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
 *   audit event via `admin_record_identity_document_preview` RPC using the caller's
 *   authenticated session BEFORE reading any bytes from private storage.
 * - Direct reviewer Storage SELECT is revoked in Migration 060 so all reads MUST flow
 *   through this audited server route (fetched server-side via admin client ONLY after
 *   RPC audit verification succeeds).
 * - Streams raw sanitized image bytes directly with strict `no-store` / `private`
 *   and `Content-Security-Policy: default-src 'none'; sandbox` headers.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ submissionId: string; documentId: string }> },
) {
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

  const { submissionId, documentId } = await context.params;
  const parsedSubId = identityUuidSchema.safeParse(submissionId);
  const parsedDocId = identityUuidSchema.safeParse(documentId);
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

  // Download private bytes ONLY after the RLS-enforced `admin_record_identity_document_preview`
  // RPC confirmed explicit `identity:review` authorization and appended an immutable audit event.
  // Using the server-only admin client allows Storage RLS to block direct reviewer bucket SELECTs.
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
