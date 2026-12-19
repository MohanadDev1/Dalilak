"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_PERMISSIONS,
  getAuthorizedAdminContext,
  hasAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Database, Json, Locale } from "@/types";
import type {
  ConfirmDeliveryInput,
  DeliveryExternalLink,
  DeliveryMode,
  DeliveryReviewStatus,
  RequestDeliveriesData,
  RequestDeliveryFileItem,
  RequestDeliveryItem,
  RequestRevisionInput,
} from "@/types/delivery";
import {
  DELIVERY_ERROR_CODES,
  DELIVERY_MAX_FILES_PER_SUBMISSION,
  DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST,
  DELIVERY_SIGNED_URL_TTL_SECONDS,
  REQUEST_DELIVERIES_BUCKET,
} from "./constants";
import {
  computeDeliveryFileSha256,
  sanitizeDeliveryFileName,
  validateDeliveryFileMetadata,
  verifyDeliveryFileMagicBytes,
} from "./file-security";
import {
  confirmDeliveryAndCompleteSchema,
  requestDeliveryRevisionSchema,
  submitDeliveryFieldsSchema,
} from "./schemas";

interface RawDeliveryRow {
  id: string;
  request_id: string;
  provider_id: string;
  submitted_by: string;
  version_number: number;
  delivery_mode: string;
  summary: string;
  completion_proof_note: string | null;
  external_links: Json;
  review_status: string;
  customer_feedback: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface RawDeliveryFileRow {
  id: string;
  delivery_id: string;
  request_id: string;
  uploaded_by: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingSchemaOrRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function")) ||
    Boolean(error.message?.includes("relation") && error.message?.includes("does not exist"))
  );
}

function revalidateDeliveryRoutes(requestId: string): void {
  revalidatePath("/ar/customer/dashboard");
  revalidatePath("/en/customer/dashboard");
  revalidatePath("/ar/account");
  revalidatePath("/en/account");
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar/customer/requests/${requestId}`);
  revalidatePath(`/en/customer/requests/${requestId}`);

  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath(`/ar/provider/requests/${requestId}`);
  revalidatePath(`/en/provider/requests/${requestId}`);

  revalidatePath("/ar/admin/requests");
  revalidatePath("/en/admin/requests");
  revalidatePath(`/ar/admin/requests/${requestId}`);
  revalidatePath(`/en/admin/requests/${requestId}`);
}

function parseExternalLinks(raw: Json): DeliveryExternalLink[] {
  if (!Array.isArray(raw)) return [];
  const out: DeliveryExternalLink[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url === "string" ? rec.url.trim() : "";
    const label =
      typeof rec.label === "string" && rec.label.trim().length > 0
        ? rec.label.trim()
        : url;
    if (url.startsWith("https://")) {
      out.push({ label, url });
    }
  }
  return out;
}

function normalizeDeliveryMode(raw: string): DeliveryMode {
  if (
    raw === "digital_files" ||
    raw === "external_links" ||
    raw === "in_person_proof" ||
    raw === "mixed"
  ) {
    return raw;
  }
  return "mixed";
}

function normalizeReviewStatus(raw: string): DeliveryReviewStatus {
  if (raw === "revision_requested" || raw === "accepted") return raw;
  return "pending_review";
}

async function verifyRequestDeliveryParticipant(
  supabase: SupabaseClient<Database>,
  requestId: string,
  userId: string,
): Promise<{
  allowed: boolean;
  isCustomer: boolean;
  isAssignedProvider: boolean;
  isAdminReader: boolean;
  requestRow: {
    id: string;
    customer_id: string;
    provider_id: string;
    status: string;
    agreement_status?: string | null;
    current_delivery_id?: string | null;
  } | null;
}> {
  const extendedRes = await supabase
    .from("service_requests")
    .select(
      "id, customer_id, provider_id, status, agreement_status, current_delivery_id",
    )
    .eq("id", requestId)
    .maybeSingle();

  let reqData: {
    id: string;
    customer_id: string;
    provider_id: string;
    status: string;
    agreement_status?: string | null;
    current_delivery_id?: string | null;
  } | null = extendedRes.data;

  if (extendedRes.error && isMissingSchemaOrRpcError(extendedRes.error)) {
    const legacyRes = await supabase
      .from("service_requests")
      .select("id, customer_id, provider_id, status")
      .eq("id", requestId)
      .maybeSingle();
    reqData = legacyRes.data;
  }

  if (!reqData) {
    return {
      allowed: false,
      isCustomer: false,
      isAssignedProvider: false,
      isAdminReader: false,
      requestRow: null,
    };
  }

  const isCustomer = reqData.customer_id === userId;
  const [providerRes, adminCtx] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select("id, user_id")
      .eq("id", reqData.provider_id)
      .maybeSingle<{ id: string; user_id: string }>(),
    getAuthorizedAdminContext(),
  ]);

  const isAssignedProvider =
    Boolean(providerRes.data) && providerRes.data?.user_id === userId;
  const isAdminReader = Boolean(
    adminCtx.ok &&
      (hasAdminPermission(adminCtx.admin, ADMIN_PERMISSIONS.REQUESTS_READ) ||
        hasAdminPermission(adminCtx.admin, ADMIN_PERMISSIONS.PAYMENTS_READ)),
  );

  return {
    allowed: isCustomer || isAssignedProvider || isAdminReader,
    isCustomer,
    isAssignedProvider,
    isAdminReader,
    requestRow: reqData,
  };
}

/**
 * Fetches all immutable delivery versions and their sanitized file metadata
 * for an authorized request participant or `requests:read` admin.
 * Strictly omits `storage_path` from all returned objects.
 */
export async function getRequestDeliveriesData(
  requestId: string,
): Promise<RequestDeliveriesData | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) return null;

    const res = await laravelFetch<RequestDeliveriesData>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}/deliveries`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    return res.ok ? res.data : null;
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) return null;

    const supabase = await createSupabaseServerClient();
    const access = await verifyRequestDeliveryParticipant(
      supabase,
      requestId.trim(),
      user.id,
    );

    if (!access.allowed || !access.requestRow) {
      return null;
    }

    const [deliveriesRes, filesRes] = await Promise.all([
      supabase
        .from("request_deliveries")
        .select(
          "id, request_id, provider_id, submitted_by, version_number, delivery_mode, summary, completion_proof_note, external_links, review_status, customer_feedback, reviewed_by, reviewed_at, created_at, updated_at",
        )
        .eq("request_id", access.requestRow.id)
        .order("version_number", { ascending: false }),
      supabase
        .from("request_delivery_files")
        .select(
          "id, delivery_id, request_id, uploaded_by, file_name, mime_type, file_size, created_at",
        )
        .eq("request_id", access.requestRow.id)
        .order("created_at", { ascending: true }),
    ]);

    if (
      (deliveriesRes.error && isMissingSchemaOrRpcError(deliveriesRes.error)) ||
      (filesRes.error && isMissingSchemaOrRpcError(filesRes.error))
    ) {
      return {
        requestId: access.requestRow.id,
        currentDeliveryId: access.requestRow.current_delivery_id ?? null,
        deliveries: [],
        totalUploadedBytes: 0,
        maxRequestBytes: DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST,
      };
    }

    const rawDeliveries = (deliveriesRes.data ?? []) as RawDeliveryRow[];
    const rawFiles = (filesRes.data ?? []) as RawDeliveryFileRow[];

    const actorIds = new Set<string>();
    for (const d of rawDeliveries) {
      actorIds.add(d.submitted_by);
      if (d.reviewed_by) actorIds.add(d.reviewed_by);
    }

    const actorNames = new Map<string, string | null>();
    if (actorIds.size > 0) {
      const { data: profiles } = await supabase
        .from("public_profiles")
        .select("id, full_name")
        .in("id", Array.from(actorIds));
      for (const p of (profiles ?? []) as Array<{
        id: string;
        full_name: string | null;
      }>) {
        actorNames.set(p.id, p.full_name);
      }
    }

    const filesByDelivery = new Map<string, RequestDeliveryFileItem[]>();
    let totalUploadedBytes = 0;

    for (const f of rawFiles) {
      totalUploadedBytes += Number(f.file_size) || 0;
      const item: RequestDeliveryFileItem = {
        id: f.id,
        deliveryId: f.delivery_id,
        requestId: f.request_id,
        fileName: f.file_name,
        mimeType: f.mime_type,
        fileSize: f.file_size,
        createdAt: f.created_at,
      };
      const list = filesByDelivery.get(f.delivery_id);
      if (list) list.push(item);
      else filesByDelivery.set(f.delivery_id, [item]);
    }

    const deliveries: RequestDeliveryItem[] = rawDeliveries.map((d) => ({
      id: d.id,
      requestId: d.request_id,
      providerId: d.provider_id,
      submittedBy: d.submitted_by,
      submittedByName: actorNames.get(d.submitted_by) ?? null,
      versionNumber: d.version_number,
      deliveryMode: normalizeDeliveryMode(d.delivery_mode),
      summary: d.summary,
      completionProofNote: d.completion_proof_note,
      externalLinks: parseExternalLinks(d.external_links),
      reviewStatus: normalizeReviewStatus(d.review_status),
      customerFeedback: d.customer_feedback,
      reviewedBy: d.reviewed_by,
      reviewedByName: d.reviewed_by
        ? (actorNames.get(d.reviewed_by) ?? null)
        : null,
      reviewedAt: d.reviewed_at,
      createdAt: d.created_at,
      updatedAt: d.updated_at,
      files: filesByDelivery.get(d.id) ?? [],
    }));

    return {
      requestId: access.requestRow.id,
      currentDeliveryId: access.requestRow.current_delivery_id ?? null,
      deliveries,
      totalUploadedBytes,
      maxRequestBytes: DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST,
    };
  } catch {
    return null;
  }
}

/**
 * Server Action: Assigned provider submits a new immutable work delivery version
 * (`in_progress -> delivered`) with staged private Storage uploads, strict
 * server-side Magic Bytes verification, atomic RPC commit, and automatic orphan
 * cleanup on any error.
 */
export async function submitRequestDeliveryAction(
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<RequestDeliveriesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const requestId = String(formData.get("requestId") ?? "").trim();
    if (!requestId) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("delivery.feedback.validationError"),
        },
      };
    }

    const forwardForm = new FormData();
    forwardForm.append(
      "deliveryMode",
      String(formData.get("deliveryMode") ?? ""),
    );
    forwardForm.append("summary", String(formData.get("summary") ?? ""));
    const proofNote = String(formData.get("completionProofNote") ?? "").trim();
    if (proofNote) {
      forwardForm.append("completionProofNote", proofNote);
    }
    const linksJson = String(formData.get("externalLinks") ?? "").trim();
    if (linksJson) {
      forwardForm.append("externalLinks", linksJson);
    }
    for (const entry of formData.getAll("deliveryFiles")) {
      if (entry instanceof File && entry.size > 0) {
        forwardForm.append("deliveryFiles[]", entry, entry.name);
      }
    }

    const res = await laravelFetch<{ deliveriesData: RequestDeliveriesData }>(
      `/api/v1/requests/${encodeURIComponent(requestId)}/deliveries`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: forwardForm,
        timeoutMs: 25_000,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DELIVERY_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tReq("delivery.feedback.submitFailed"),
        },
      };
    }

    revalidateDeliveryRoutes(requestId);
    return { success: true, data: res.data.deliveriesData };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DELIVERY_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) return auth.result;
  const user = auth.user;

  // Parse external links JSON array safely
  let rawExternalLinks: unknown = [];
  const linksJson = String(formData.get("externalLinks") ?? "").trim();
  if (linksJson) {
    try {
      rawExternalLinks = JSON.parse(linksJson);
    } catch {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.INVALID_EXTERNAL_LINK,
          message: tReq("delivery.feedback.invalidExternalLink"),
        },
      };
    }
  }

  const parsedFields = submitDeliveryFieldsSchema.safeParse({
    requestId: String(formData.get("requestId") ?? ""),
    deliveryMode: String(formData.get("deliveryMode") ?? ""),
    summary: String(formData.get("summary") ?? ""),
    completionProofNote: String(formData.get("completionProofNote") ?? ""),
    externalLinks: rawExternalLinks,
  });

  if (!parsedFields.success) {
    const hasLinkError = parsedFields.error.issues.some(
      (i) => i.message === "INVALID_EXTERNAL_LINK",
    );
    const hasSummaryError = parsedFields.error.issues.some(
      (i) => i.path[0] === "summary",
    );
    return {
      success: false,
      error: {
        code: hasLinkError
          ? DELIVERY_ERROR_CODES.INVALID_EXTERNAL_LINK
          : DELIVERY_ERROR_CODES.VALIDATION_ERROR,
        message: hasLinkError
          ? tReq("delivery.feedback.invalidExternalLink")
          : hasSummaryError
            ? tReq("delivery.feedback.summaryRequired")
            : tReq("delivery.feedback.validationError"),
      },
    };
  }

  const values = parsedFields.data;

  // Collect uploaded files from FormData
  const rawFiles = formData
    .getAll("deliveryFiles")
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);

  if (rawFiles.length > DELIVERY_MAX_FILES_PER_SUBMISSION) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.TOO_MANY_FILES,
        message: tReq("delivery.feedback.tooManyFiles"),
      },
    };
  }

  // Enforce mode-specific non-empty artifact requirement BEFORE touching storage
  const hasProofNote = Boolean(
    values.completionProofNote && values.completionProofNote.length >= 10,
  );
  if (
    (values.deliveryMode === "digital_files" && rawFiles.length === 0) ||
    (values.deliveryMode === "external_links" &&
      values.externalLinks.length === 0) ||
    (values.deliveryMode === "in_person_proof" && !hasProofNote) ||
    (values.deliveryMode === "mixed" &&
      rawFiles.length === 0 &&
      values.externalLinks.length === 0 &&
      !hasProofNote)
  ) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.ARTIFACT_REQUIRED,
        message: tReq("delivery.feedback.artifactRequired"),
      },
    };
  }

  // Verify authorization & current status before staging any files
  const supabase = await createSupabaseServerClient();
  const access = await verifyRequestDeliveryParticipant(
    supabase,
    values.requestId,
    user.id,
  );

  if (!access.isAssignedProvider || !access.requestRow) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.FORBIDDEN,
        message: tReq("delivery.feedback.onlyProviderCanDeliver"),
      },
    };
  }

  if (access.requestRow.status !== "in_progress") {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.INVALID_STATUS,
        message: tReq("delivery.feedback.mustBeInProgress"),
      },
    };
  }

  if (access.requestRow.agreement_status !== "approved") {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.AGREEMENT_NOT_APPROVED,
        message: tReq("delivery.feedback.agreementRequiredBeforeDelivery"),
      },
    };
  }

  // Check cumulative 25 MB request quota and verify every file's metadata + Magic Bytes
  const existingData = await getRequestDeliveriesData(values.requestId);
  const existingBytes = existingData?.totalUploadedBytes ?? 0;

  const validatedFiles: Array<{
    bytes: Uint8Array;
    mimeType: string;
    extension: string;
    safeFileName: string;
    fileSize: number;
    sha256Hex: string;
    storagePath: string;
  }> = [];

  let batchBytes = 0;

  for (const file of rawFiles) {
    const metaCheck = validateDeliveryFileMetadata({
      name: file.name,
      type: file.type,
      size: file.size,
    });

    if (!metaCheck.valid) {
      return {
        success: false,
        error: {
          code: metaCheck.code,
          message:
            metaCheck.code === DELIVERY_ERROR_CODES.FILE_TOO_LARGE
              ? tReq("delivery.feedback.fileTooLarge")
              : tReq("delivery.feedback.invalidFileType"),
        },
      };
    }

    batchBytes += file.size;
    if (existingBytes + batchBytes > DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.REQUEST_QUOTA_EXCEEDED,
          message: tReq("delivery.feedback.requestQuotaExceeded"),
        },
      };
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!verifyDeliveryFileMagicBytes(bytes, metaCheck.mimeType)) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE,
          message: tReq("delivery.feedback.invalidFileType"),
        },
      };
    }

    validatedFiles.push({
      bytes,
      mimeType: metaCheck.mimeType,
      extension: metaCheck.extension,
      safeFileName: sanitizeDeliveryFileName(file.name, metaCheck.extension),
      fileSize: file.size,
      sha256Hex: computeDeliveryFileSha256(bytes),
      storagePath: buildUuidStoragePath(
        `${values.requestId}/${user.id}`,
        metaCheck.extension,
      ),
    });
  }

  // Stage files into private `request-deliveries` bucket with guaranteed orphan cleanup
  const uploadedPaths: string[] = [];
  try {
    for (const item of validatedFiles) {
      const { error: uploadError } = await supabase.storage
        .from(REQUEST_DELIVERIES_BUCKET)
        .upload(item.storagePath, item.bytes, {
          contentType: item.mimeType,
          upsert: false,
        });

      if (uploadError) {
        if (uploadedPaths.length > 0) {
          await safeRemoveStoragePaths(
            supabase,
            REQUEST_DELIVERIES_BUCKET,
            uploadedPaths,
          );
        }
        return {
          success: false,
          error: {
            code: DELIVERY_ERROR_CODES.UPLOAD_FAILED,
            message: tReq("delivery.feedback.uploadFailed"),
          },
        };
      }

      uploadedPaths.push(item.storagePath);
    }

    const filesPayload = validatedFiles.map((f) => ({
      storage_path: f.storagePath,
      file_name: f.safeFileName,
      mime_type: f.mimeType,
      file_size: f.fileSize,
      sha256_hex: f.sha256Hex,
    }));

    const { error: rpcError } = await supabase.rpc("submit_request_delivery", {
      p_request_id: values.requestId,
      p_delivery_mode: values.deliveryMode,
      p_summary: values.summary,
      p_completion_proof_note: values.completionProofNote,
      p_external_links: values.externalLinks as unknown as Json,
      p_files: filesPayload as unknown as Json,
    });

    if (rpcError) {
      if (uploadedPaths.length > 0) {
        await safeRemoveStoragePaths(
          supabase,
          REQUEST_DELIVERIES_BUCKET,
          uploadedPaths,
        );
      }

      if (isMissingSchemaOrRpcError(rpcError)) {
        return {
          success: false,
          error: {
            code: DELIVERY_ERROR_CODES.MIGRATION_REQUIRED,
            message: tReq("delivery.feedback.migrationRequired"),
          },
        };
      }

      const msg = rpcError.message ?? "";
      if (msg.includes("REQUEST_STORAGE_QUOTA_EXCEEDED")) {
        return {
          success: false,
          error: {
            code: DELIVERY_ERROR_CODES.REQUEST_QUOTA_EXCEEDED,
            message: tReq("delivery.feedback.requestQuotaExceeded"),
          },
        };
      }
      if (msg.includes("AGREEMENT_NOT_APPROVED")) {
        return {
          success: false,
          error: {
            code: DELIVERY_ERROR_CODES.AGREEMENT_NOT_APPROVED,
            message: tReq("delivery.feedback.agreementRequiredBeforeDelivery"),
          },
        };
      }
      if (msg.includes("INVALID_EXTERNAL_LINK")) {
        return {
          success: false,
          error: {
            code: DELIVERY_ERROR_CODES.INVALID_EXTERNAL_LINK,
            message: tReq("delivery.feedback.invalidExternalLink"),
          },
        };
      }

      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.SAVE_FAILED,
          message: tReq("delivery.feedback.submitFailed"),
        },
      };
    }
  } catch {
    if (uploadedPaths.length > 0) {
      await safeRemoveStoragePaths(
        supabase,
        REQUEST_DELIVERIES_BUCKET,
        uploadedPaths,
      );
    }
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SAVE_FAILED,
        message: tReq("delivery.feedback.submitFailed"),
      },
    };
  }

  revalidateDeliveryRoutes(values.requestId);
  const refreshed = await getRequestDeliveriesData(values.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SAVE_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

/**
 * Server Action: Customer owner requests revisions on the current delivery
 * (`delivered -> revision_requested`) with a mandatory clear reason.
 */
export async function requestDeliveryRevisionAction(
  rawInput: RequestRevisionInput,
  localeInput?: Locale,
): Promise<ActionResult<RequestDeliveriesData>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = requestDeliveryRevisionSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("delivery.feedback.revisionReasonRequired"),
        },
      };
    }

    const res = await laravelFetch<{ deliveriesData: RequestDeliveriesData }>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/deliveries/request-revision`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: {
          deliveryId: parsed.data.deliveryId,
          reason: parsed.data.reason,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DELIVERY_ERROR_CODES.SAVE_FAILED,
          message:
            res.error.message || tReq("delivery.feedback.revisionSubmitFailed"),
        },
      };
    }

    revalidateDeliveryRoutes(parsed.data.requestId);
    return { success: true, data: res.data.deliveriesData };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DELIVERY_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) return auth.result;

  const parsed = requestDeliveryRevisionSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("delivery.feedback.revisionReasonRequired"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error: rpcError } = await supabase.rpc("request_delivery_revision", {
    p_request_id: parsed.data.requestId,
    p_delivery_id: parsed.data.deliveryId,
    p_reason: parsed.data.reason,
  });

  if (rpcError) {
    if (isMissingSchemaOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("delivery.feedback.migrationRequired"),
        },
      };
    }

    const msg = rpcError.message ?? "";
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.FORBIDDEN,
          message: tReq("delivery.feedback.onlyCustomerCanReviewDelivery"),
        },
      };
    }
    if (msg.includes("STALE_DELIVERY_VERSION")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.STALE_VERSION,
          message: tReq("delivery.feedback.staleVersionError"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SAVE_FAILED,
        message: tReq("delivery.feedback.revisionSubmitFailed"),
      },
    };
  }

  revalidateDeliveryRoutes(parsed.data.requestId);
  const refreshed = await getRequestDeliveriesData(parsed.data.requestId);
  if (!refreshed) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SAVE_FAILED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  return { success: true, data: refreshed };
}

/**
 * Server Action: Customer owner explicitly confirms delivery receipt and
 * atomically completes the order (`delivered -> completed`) ONLY when:
 * - Current delivery matches `deliveryId` and has no pending revision
 * - Full payment gate (`can_complete_order`) is satisfied in PostgreSQL
 */
export async function confirmDeliveryAndCompleteAction(
  rawInput: ConfirmDeliveryInput,
  localeInput?: Locale,
): Promise<ActionResult<{ requestId: string; status: "completed" }>> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const parsed = confirmDeliveryAndCompleteSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("delivery.feedback.validationError"),
        },
      };
    }

    const res = await laravelFetch<{ requestId: string; status: "completed" }>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/deliveries/confirm-complete`,
      {
        method: "POST",
        bearerToken: token,
        locale,
        body: { deliveryId: parsed.data.deliveryId },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DELIVERY_ERROR_CODES.SAVE_FAILED,
          message: res.error.message || tReq("delivery.feedback.confirmFailed"),
        },
      };
    }

    revalidateDeliveryRoutes(parsed.data.requestId);
    return { success: true, data: res.data };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    DELIVERY_ERROR_CODES.UNAUTHORIZED,
    tReq("feedback.unauthorizedError"),
  );
  if (!auth.ok) return auth.result;

  const parsed = confirmDeliveryAndCompleteSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("delivery.feedback.validationError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error: rpcError } = await supabase.rpc(
    "confirm_request_delivery_and_complete",
    {
      p_request_id: parsed.data.requestId,
      p_expected_delivery_id: parsed.data.deliveryId,
    },
  );

  if (rpcError) {
    if (isMissingSchemaOrRpcError(rpcError)) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.MIGRATION_REQUIRED,
          message: tReq("delivery.feedback.migrationRequired"),
        },
      };
    }

    const msg = rpcError.message ?? "";
    if (msg.includes("DISPUTE_HOLD_ACTIVE")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.DISPUTE_HOLD_ACTIVE,
          message: tReq("delivery.feedback.disputeHoldActive"),
        },
      };
    }
    if (msg.includes("PAYMENT_GATE_BLOCKED")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.PAYMENT_GATE_BLOCKED,
          message: tReq("delivery.feedback.fullPaymentRequiredToComplete"),
        },
      };
    }
    if (msg.includes("ALREADY_COMPLETED")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.ALREADY_COMPLETED,
          message: tReq("delivery.feedback.alreadyCompleted"),
        },
      };
    }
    if (msg.includes("STALE_DELIVERY_VERSION")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.STALE_VERSION,
          message: tReq("delivery.feedback.staleVersionError"),
        },
      };
    }
    if (msg.includes("FORBIDDEN")) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.FORBIDDEN,
          message: tReq("delivery.feedback.onlyCustomerCanConfirmDelivery"),
        },
      };
    }

    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SAVE_FAILED,
        message: tReq("delivery.feedback.confirmFailed"),
      },
    };
  }

  revalidateDeliveryRoutes(parsed.data.requestId);
  return {
    success: true,
    data: {
      requestId: parsed.data.requestId,
      status: "completed",
    },
  };
}

const INLINE_PREVIEWABLE_DELIVERY_MIMES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const DELIVERY_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Server Action: Generates a short-lived (5-minute) private Signed URL to view
 * or download a committed delivery file after re-verifying participant or
 * `requests:read` admin authorization.
 */
export async function getDeliveryFileSignedUrlAction(
  fileId: string,
  localeInput?: Locale,
): Promise<
  ActionResult<{
    signedUrl: string;
    mimeType: string;
    fileName: string;
  }>
> {
  const locale = resolveSafeLocale(localeInput);
  const tReq = await getTranslations({ locale, namespace: "Requests" });

  if (isLaravelR06AdapterEnabled()) {
    const normalizedFileId = typeof fileId === "string" ? fileId.trim() : "";
    if (!DELIVERY_UUID_REGEX.test(normalizedFileId)) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
          message: tReq("delivery.feedback.fileNotFound"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: DELIVERY_ERROR_CODES.UNAUTHORIZED,
          message: tReq("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{
      signedUrl: string;
      mimeType: string;
      fileName: string;
    }>(
      `/api/v1/deliveries/files/${encodeURIComponent(normalizedFileId)}/download-url`,
      {
        method: "GET",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || DELIVERY_ERROR_CODES.NOT_FOUND,
          message:
            res.error.message || tReq("delivery.feedback.filePreviewFailed"),
        },
      };
    }

    return {
      success: true,
      data: {
        signedUrl: res.data.signedUrl,
        mimeType: res.data.mimeType,
        fileName: res.data.fileName,
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tReq("feedback.genericError"),
      },
    };
  }

  const normalizedFileId = typeof fileId === "string" ? fileId.trim() : "";
  if (!DELIVERY_UUID_REGEX.test(normalizedFileId)) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.VALIDATION_ERROR,
        message: tReq("delivery.feedback.fileNotFound"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.UNAUTHORIZED,
        message: tReq("feedback.unauthorizedError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: fileRow } = await supabase
    .from("request_delivery_files")
    .select("id, request_id, storage_path, mime_type, file_name")
    .eq("id", normalizedFileId)
    .maybeSingle<{
      id: string;
      request_id: string;
      storage_path: string;
      mime_type: string;
      file_name: string;
    }>();

  if (!fileRow) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.NOT_FOUND,
        message: tReq("delivery.feedback.fileNotFound"),
      },
    };
  }

  const access = await verifyRequestDeliveryParticipant(
    supabase,
    fileRow.request_id,
    user.id,
  );
  if (!access.allowed) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.FORBIDDEN,
        message: tReq("feedback.unauthorizedError"),
      },
    };
  }

  const shouldForceDownload = !INLINE_PREVIEWABLE_DELIVERY_MIMES.has(
    fileRow.mime_type.toLowerCase(),
  );
  const { data: signed, error: signError } = await supabase.storage
    .from(REQUEST_DELIVERIES_BUCKET)
    .createSignedUrl(
      fileRow.storage_path,
      DELIVERY_SIGNED_URL_TTL_SECONDS,
      shouldForceDownload ? { download: fileRow.file_name } : undefined,
    );

  if (signError || !signed?.signedUrl) {
    return {
      success: false,
      error: {
        code: DELIVERY_ERROR_CODES.NOT_FOUND,
        message: tReq("delivery.feedback.filePreviewFailed"),
      },
    };
  }

  return {
    success: true,
    data: {
      signedUrl: signed.signedUrl,
      mimeType: fileRow.mime_type,
      fileName: fileRow.file_name,
    },
  };
}
