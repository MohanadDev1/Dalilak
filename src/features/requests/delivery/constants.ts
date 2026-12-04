import type {
  AllowedDeliveryMimeType,
  DeliveryMode,
} from "@/types/delivery";

export const REQUEST_DELIVERIES_BUCKET = "request-deliveries";

/**
 * Per-file, per-submission, and per-request storage limits calibrated for
 * Supabase Free Plan sustainability and abuse prevention.
 */
export const DELIVERY_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file
export const DELIVERY_MAX_FILES_PER_SUBMISSION = 5;
export const DELIVERY_MAX_TOTAL_BYTES_PER_REQUEST = 25 * 1024 * 1024; // 25 MB cumulative per request
export const DELIVERY_MAX_EXTERNAL_LINKS = 5;

/**
 * Short-lived signed URL TTL (seconds) for private delivery file download/preview.
 */
export const DELIVERY_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export const DELIVERY_MODES = [
  "digital_files",
  "external_links",
  "in_person_proof",
  "mixed",
] as const satisfies readonly DeliveryMode[];

export const DELIVERY_ALLOWED_MIME_TYPES: readonly AllowedDeliveryMimeType[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "application/zip",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
] as const;

export const DELIVERY_MIME_TO_EXTENSION: Readonly<
  Record<AllowedDeliveryMimeType, string>
> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "application/zip": "zip",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "pptx",
} as const;

export const DELIVERY_EXTENSION_TO_MIME: Readonly<
  Record<string, AllowedDeliveryMimeType>
> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  zip: "application/zip",
  txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as const;

/**
 * Dangerous or scriptable extensions explicitly blocked even if spoofed as an
 * allowed MIME type or hidden inside double extensions (e.g. `report.pdf.exe`).
 */
export const DELIVERY_BLOCKED_EXTENSIONS: ReadonlySet<string> = new Set([
  "html",
  "htm",
  "xhtml",
  "mhtml",
  "svg",
  "svgz",
  "exe",
  "dll",
  "bat",
  "cmd",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "psm1",
  "js",
  "mjs",
  "cjs",
  "jsx",
  "ts",
  "tsx",
  "php",
  "phtml",
  "phar",
  "py",
  "pyc",
  "rb",
  "pl",
  "cgi",
  "jar",
  "war",
  "ear",
  "msi",
  "msp",
  "vbs",
  "vbe",
  "wsf",
  "wsh",
  "scr",
  "com",
  "pif",
  "hta",
  "apk",
  "dmg",
  "pkg",
  "iso",
  "lnk",
  "reg",
  "inf",
  "swf",
  "xml",
]);

/**
 * Explicit security limitation notice: MIME allowlist + server-side Magic Bytes
 * signature checks prevent type spoofing and scriptable formats, but do NOT
 * constitute an antivirus/malware scanning engine.
 */
export const DELIVERY_SECURITY_LIMITATION_NOTE =
  "MIME allowlisting and binary Magic Bytes verification defend against spoofed extensions and scriptable web payloads, but are not a substitute for dedicated antivirus/malware scanning.";

export const DELIVERY_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "DELIVERY_SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "DELIVERY_UNAUTHORIZED",
  FORBIDDEN: "DELIVERY_FORBIDDEN",
  VALIDATION_ERROR: "DELIVERY_VALIDATION_ERROR",
  NOT_FOUND: "DELIVERY_NOT_FOUND",
  INVALID_STATUS: "DELIVERY_INVALID_STATUS",
  AGREEMENT_NOT_APPROVED: "DELIVERY_AGREEMENT_NOT_APPROVED",
  INVALID_FILE_TYPE: "DELIVERY_INVALID_FILE_TYPE",
  FILE_TOO_LARGE: "DELIVERY_FILE_TOO_LARGE",
  TOO_MANY_FILES: "DELIVERY_TOO_MANY_FILES",
  REQUEST_QUOTA_EXCEEDED: "DELIVERY_REQUEST_QUOTA_EXCEEDED",
  INVALID_EXTERNAL_LINK: "DELIVERY_INVALID_EXTERNAL_LINK",
  ARTIFACT_REQUIRED: "DELIVERY_ARTIFACT_REQUIRED",
  UPLOAD_FAILED: "DELIVERY_UPLOAD_FAILED",
  PAYMENT_GATE_BLOCKED: "DELIVERY_PAYMENT_GATE_BLOCKED",
  DISPUTE_HOLD_ACTIVE: "DELIVERY_DISPUTE_HOLD_ACTIVE",
  STALE_VERSION: "DELIVERY_STALE_VERSION",
  ALREADY_COMPLETED: "DELIVERY_ALREADY_COMPLETED",
  SAVE_FAILED: "DELIVERY_SAVE_FAILED",
  MIGRATION_REQUIRED: "DELIVERY_MIGRATION_REQUIRED",
} as const;
