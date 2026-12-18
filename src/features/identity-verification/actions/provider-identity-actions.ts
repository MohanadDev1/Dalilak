"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { isValidLocale } from "@/lib/i18n/routing";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  buildUuidStoragePath,
  createSupabaseServerClient,
  safeRemoveStoragePaths,
} from "@/lib/supabase";
import type { ActionResult, Json, Locale, ProviderProfileRow } from "@/types";
import {
  IDENTITY_DOCUMENTS_BUCKET,
  IDENTITY_ERROR_CODES,
  IDENTITY_MIME_TO_EXTENSION,
  IDENTITY_REQUIRED_SIDES_BY_TYPE,
  IDENTITY_SUBMIT_RATE_LIMIT,
  type IdentityDocumentSide,
  type IdentityDocumentType,
} from "../constants";
import {
  computeSubmissionContentHash,
  inspectAndSanitizeIdentityImage,
} from "../lib/document-security";
import {
  identityDocumentTypeSchema,
  parseIdentityRpcError,
  parseProviderOwnIdentityStatusPayload,
} from "../schemas";
import { triggerImmediateScreeningBestEffort } from "../server/screening-worker";
import type { ProviderOwnIdentityStatus } from "../types";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateIdentityRoutes(): void {
  for (const loc of ["ar", "en"] as const) {
    revalidatePath(`/${loc}${ROUTES.provider.workspace}`);
    revalidatePath(`/${loc}${ROUTES.provider.profile}`);
    revalidatePath(`/${loc}${ROUTES.provider.dashboard}`);
    revalidatePath(`/${loc}/admin/providers`);
    revalidatePath(`/${loc}/admin/dashboard`);
  }
}

export interface SubmitProviderIdentityResult {
  submissionId: string;
  providerId: string;
  documentType: IdentityDocumentType;
  submissionVersion: number;
  status: string;
  submittedAt: string;
}

/**
 * Fetches the authenticated provider's sanitized identity verification status.
 * Strictly omits AI scores, screening reports, internal reviewer notes, and
 * private storage paths.
 */
export async function getProviderOwnIdentityStatusAction(
  localeInput?: Locale,
): Promise<ActionResult<ProviderOwnIdentityStatus>> {
  const locale = resolveSafeLocale(localeInput);
  const t = await getTranslations({ locale, namespace: "IdentityVerification" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      };
    }

    const res = await laravelFetch<{
      ownIdentityStatus: ProviderOwnIdentityStatus;
    }>("/api/v1/provider/identity", {
      method: "GET",
      bearerToken: token,
      locale,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || t("feedback.loadError"),
        },
      };
    }

    return { success: true, data: res.data.ownIdentityStatus };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: t("feedback.supabaseNotConfigured"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
        message: t("feedback.unauthorized"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_provider_own_identity_status");

    if (error) {
      const code = parseIdentityRpcError(error.message, error.code);
      if (code === IDENTITY_ERROR_CODES.MIGRATION_REQUIRED) {
        return {
          success: true,
          data: {
            hasProviderProfile: false,
            providerId: null,
            status: "not_submitted",
            verifiedAt: null,
            totalVersions: 0,
            canSubmit: false,
            submission: null,
          },
        };
      }
      return {
        success: false,
        error: {
          code,
          message:
            code === IDENTITY_ERROR_CODES.UNAUTHORIZED
              ? t("feedback.unauthorized")
              : t("feedback.loadError"),
        },
      };
    }

    const parsed = parseProviderOwnIdentityStatusPayload(data);
    if (!parsed) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.SERVER_ERROR,
          message: t("feedback.loadError"),
        },
      };
    }

    return { success: true, data: parsed };
  } catch {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Provider Server Action: validates, strips EXIF/metadata from, uploads to
 * private `provider-identity-documents` bucket (UUID paths under owner RLS),
 * and atomically submits an identity verification version with an idempotent
 * screening job.
 */
export async function submitProviderIdentityVerificationAction(
  formData: FormData,
  localeInput?: Locale,
): Promise<ActionResult<SubmitProviderIdentityResult>> {
  const locale = resolveSafeLocale(localeInput);
  const [t, tErrors] = await Promise.all([
    getTranslations({ locale, namespace: "IdentityVerification" }),
    getTranslations({ locale, namespace: "Errors" }),
  ]);

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.UNAUTHORIZED,
          message: tErrors("unauthorized"),
        },
      };
    }

    const rawDocType = String(formData.get("documentType") ?? "").trim().toLowerCase();
    const parsedDocType = identityDocumentTypeSchema.safeParse(rawDocType);
    if (!parsedDocType.success) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
          message: t("validation.invalidDocumentType"),
        },
      };
    }

    const forward = new FormData();
    forward.set("documentType", parsedDocType.data);
    forward.set(
      "consentAccepted",
      String(formData.get("consentAccepted") ?? "false"),
    );

    const sideKeys: Array<[string, string]> = [
      ["file_front", "front"],
      ["front", "front"],
      ["file_back", "back"],
      ["back", "back"],
      ["file_passport_photo_page", "passport_photo_page"],
      ["passport_photo_page", "passport_photo_page"],
    ];
    for (const [srcKey, dstKey] of sideKeys) {
      const entry = formData.get(srcKey);
      if (entry instanceof File && entry.size > 0 && !forward.has(dstKey)) {
        forward.set(dstKey, entry);
      }
    }

    const res = await laravelFetch<{
      submissionId: string;
      submissionVersion: number;
      status: string;
      ownIdentityStatus?: ProviderOwnIdentityStatus | null;
    }>("/api/v1/provider/identity", {
      method: "POST",
      bearerToken: token,
      locale,
      body: forward,
    });

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || t("feedback.submitError"),
        },
      };
    }

    revalidateIdentityRoutes();
    return {
      success: true,
      data: {
        submissionId: res.data.submissionId,
        providerId: res.data.ownIdentityStatus?.providerId ?? "",
        documentType: parsedDocType.data,
        submissionVersion: res.data.submissionVersion,
        status: res.data.status,
        submittedAt:
          res.data.ownIdentityStatus?.submission?.submittedAt ??
          new Date().toISOString(),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: t("feedback.supabaseNotConfigured"),
      },
    };
  }

  // 1. Fail-closed active non-suspended user check
  const auth = await resolveActiveMutationUser(
    locale,
    IDENTITY_ERROR_CODES.UNAUTHORIZED,
    tErrors("unauthorized"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  // 2. Per-user rate limit against spam/duplicate submission floods
  const rateCheck = await checkRateLimit({
    key: `identity-submit:${user.id}`,
    limit: IDENTITY_SUBMIT_RATE_LIMIT.limit,
    windowSeconds: IDENTITY_SUBMIT_RATE_LIMIT.windowSeconds,
  });
  if (!rateCheck.allowed) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.RATE_LIMITED,
        message: t("feedback.rateLimited"),
      },
    };
  }

  // 3. Validate document type & explicit privacy notice consent
  const rawDocType = String(formData.get("documentType") ?? "").trim().toLowerCase();
  const parsedDocType = identityDocumentTypeSchema.safeParse(rawDocType);
  if (!parsedDocType.success) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.invalidDocumentType"),
      },
    };
  }
  const documentType: IdentityDocumentType = parsedDocType.data;

  const consentAccepted =
    String(formData.get("consentAccepted") ?? "").trim().toLowerCase() === "true";
  if (!consentAccepted) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.CONSENT_REQUIRED,
        message: t("validation.consentRequired"),
      },
    };
  }

  const requiredSides = IDENTITY_REQUIRED_SIDES_BY_TYPE[documentType];

  // 4. Inspect, validate Magic Bytes & dimensions, and strip metadata on every required side
  const inspectedDocs: Array<{
    side: IdentityDocumentSide;
    sanitizedBytes: Uint8Array;
    mimeType: "image/jpeg" | "image/png" | "image/webp";
    fileName: string;
    fileSizeBytes: number;
    sha256Hash: string;
    width: number;
    height: number;
    metadataStripped: boolean;
  }> = [];

  for (const side of requiredSides) {
    const fileEntry = formData.get(`file_${side}`);
    if (!(fileEntry instanceof File) || fileEntry.size <= 0) {
      return {
        success: false,
        error: {
          code: IDENTITY_ERROR_CODES.MISSING_REQUIRED_SIDES,
          message:
            documentType === "national_id"
              ? t("validation.nationalIdSidesRequired")
              : t("validation.passportPageRequired"),
        },
      };
    }

    const rawBytes = new Uint8Array(await fileEntry.arrayBuffer());
    const inspection = inspectAndSanitizeIdentityImage({
      bytes: rawBytes,
      declaredMimeType: fileEntry.type,
      originalFileName: fileEntry.name || `identity_${side}.jpg`,
      side,
    });

    if (!inspection.ok) {
      const msg =
        inspection.code === IDENTITY_ERROR_CODES.FILE_TOO_LARGE
          ? t("validation.fileTooLarge")
          : inspection.code === IDENTITY_ERROR_CODES.FILE_TOO_SMALL
            ? t("validation.fileTooSmall")
            : inspection.code === IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED
              ? t("validation.maliciousFileRejected")
              : t("validation.invalidFileType");
      return {
        success: false,
        error: { code: inspection.code, message: msg },
      };
    }

    inspectedDocs.push({
      side,
      sanitizedBytes: inspection.sanitizedBytes,
      mimeType: inspection.mimeType,
      fileName: inspection.fileName,
      fileSizeBytes: inspection.fileSizeBytes,
      sha256Hash: inspection.sha256Hash,
      width: inspection.width,
      height: inspection.height,
      metadataStripped: inspection.metadataStripped,
    });
  }

  // Reject identical front/back files immediately before uploading
  if (
    documentType === "national_id" &&
    inspectedDocs.length === 2 &&
    inspectedDocs[0]?.sha256Hash === inspectedDocs[1]?.sha256Hash
  ) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.VALIDATION_ERROR,
        message: t("validation.duplicateSidesError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();

  // 5. Resolve caller's own provider profile under RLS (never service_role!)
  const { data: providerProfile, error: provErr } = await supabase
    .from("provider_profiles")
    .select("id, user_id")
    .eq("user_id", user.id)
    .maybeSingle<Pick<ProviderProfileRow, "id" | "user_id">>();

  if (provErr || !providerProfile) {
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.PROVIDER_PROFILE_REQUIRED,
        message: t("feedback.providerProfileRequired"),
      },
    };
  }

  // 6. Upload sanitized bytes to private bucket under `<user_id>/<provider_id>/<uuid>.<ext>`
  const uploadedPaths: string[] = [];
  const rpcDocsPayload: Array<Record<string, unknown>> = [];

  try {
    for (const doc of inspectedDocs) {
      const ext = IDENTITY_MIME_TO_EXTENSION[doc.mimeType];
      const storagePath = buildUuidStoragePath(
        `${user.id}/${providerProfile.id}`,
        ext,
      );

      const { error: uploadErr } = await supabase.storage
        .from(IDENTITY_DOCUMENTS_BUCKET)
        .upload(storagePath, doc.sanitizedBytes, {
          contentType: doc.mimeType,
          cacheControl: "0",
          upsert: false,
        });

      if (uploadErr) {
        await safeRemoveStoragePaths(
          supabase,
          IDENTITY_DOCUMENTS_BUCKET,
          uploadedPaths,
        );
        return {
          success: false,
          error: {
            code: IDENTITY_ERROR_CODES.STORAGE_UPLOAD_FAILED,
            message: t("feedback.uploadError"),
          },
        };
      }

      uploadedPaths.push(storagePath);
      rpcDocsPayload.push({
        document_side: doc.side,
        storage_path: storagePath,
        file_name: doc.fileName,
        mime_type: doc.mimeType,
        file_size_bytes: doc.fileSizeBytes,
        sha256_hash: doc.sha256Hash,
        image_width: doc.width,
        image_height: doc.height,
        metadata_stripped: doc.metadataStripped,
      });
    }

    const contentHash = computeSubmissionContentHash(
      documentType,
      inspectedDocs.map((d) => ({ side: d.side, sha256: d.sha256Hash })),
    );

    // 7. Atomic RPC commit (validates storage ownership, versions, active-submission lock, creates idempotent job)
    const { data: rpcData, error: rpcErr } = await supabase.rpc(
      "submit_provider_identity_verification",
      {
        p_document_type: documentType,
        p_documents: rpcDocsPayload as unknown as Json,
        p_content_hash: contentHash,
        p_provider_consent_accepted: true,
      },
    );

    if (rpcErr || !rpcData || typeof rpcData !== "object") {
      await safeRemoveStoragePaths(
        supabase,
        IDENTITY_DOCUMENTS_BUCKET,
        uploadedPaths,
      );

      const code = parseIdentityRpcError(rpcErr?.message, rpcErr?.code);
      const message =
        code === IDENTITY_ERROR_CODES.DUPLICATE_ACTIVE_SUBMISSION
          ? t("feedback.duplicateActiveSubmission")
          : code === IDENTITY_ERROR_CODES.ALREADY_APPROVED
            ? t("feedback.alreadyApproved")
            : code === IDENTITY_ERROR_CODES.UNCHANGED_SUBMISSION
              ? t("feedback.unchangedSubmission")
              : code === IDENTITY_ERROR_CODES.MISSING_REQUIRED_SIDES
                ? t("validation.nationalIdSidesRequired")
                : t("feedback.submitError");

      return {
        success: false,
        error: { code, message },
      };
    }

    // 8. Trigger bounded immediate local screening (falls back durably to cron worker on failure)
    await triggerImmediateScreeningBestEffort();

    revalidateIdentityRoutes();

    const resultRecord = rpcData as Record<string, unknown>;
    return {
      success: true,
      data: {
        submissionId: String(resultRecord.submission_id ?? ""),
        providerId: String(resultRecord.provider_id ?? providerProfile.id),
        documentType,
        submissionVersion: Number(resultRecord.submission_version ?? 1) || 1,
        status: String(resultRecord.status ?? "screening_pending"),
        submittedAt: String(
          resultRecord.submitted_at ?? new Date().toISOString(),
        ),
      },
    };
  } catch {
    await safeRemoveStoragePaths(
      supabase,
      IDENTITY_DOCUMENTS_BUCKET,
      uploadedPaths,
    );
    return {
      success: false,
      error: {
        code: IDENTITY_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.submitError"),
      },
    };
  }
}
