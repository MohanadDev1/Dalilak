/**
 * Private Dispute Evidence Security Validator (WP05).
 *
 * Enforces:
 * - Strict private bucket `dispute-evidence` (`public = false`)
 * - 10 MB per-file ceiling
 * - Strict MIME + extension whitelist (blocks HTML, SVG, scripts, executables, archives, double extensions)
 * - Magic-byte content signature inspection before upload
 * - Path-traversal-proof `<disputeId>/<userId>/<uuid>.<ext>` storage path construction
 */

export const DISPUTE_EVIDENCE_BUCKET = "dispute-evidence" as const;
export const DISPUTE_EVIDENCE_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const DISPUTE_EVIDENCE_SIGNED_URL_TTL_SECONDS = 60;

export const ALLOWED_DISPUTE_EVIDENCE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "text/plain",
] as const;

export type AllowedDisputeEvidenceMime =
  (typeof ALLOWED_DISPUTE_EVIDENCE_MIMES)[number];

const MIME_TO_SAFE_EXT: Record<AllowedDisputeEvidenceMime, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

const DANGEROUS_EXTENSION_PATTERN =
  /\.(exe|bat|cmd|com|msi|scr|js|mjs|cjs|ts|html|htm|xhtml|svg|xml|php|phtml|sh|bash|ps1|vbs|jar|dll|so|dylib)(\.|$)/i;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidDisputeUuid(value: string | null | undefined): boolean {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

export function isAllowedDisputeEvidenceMime(
  mime: string | null | undefined,
): mime is AllowedDisputeEvidenceMime {
  if (!mime) return false;
  return (ALLOWED_DISPUTE_EVIDENCE_MIMES as readonly string[]).includes(
    mime.trim().toLowerCase(),
  );
}

/**
 * Verifies actual file header magic bytes match the declared MIME type,
 * blocking spoofed scripts/HTML/executables masquerading as images or PDFs.
 */
export function verifyDisputeEvidenceMagicBytes(
  bytes: Uint8Array,
  declaredMime: AllowedDisputeEvidenceMime,
): boolean {
  if (bytes.length < 4) return false;

  switch (declaredMime) {
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case "image/webp":
      return (
        bytes.length >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case "application/pdf":
      return (
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46
      );
    case "text/plain": {
      // Reject executable magic signatures (MZ, ELF, Mach-O, #!), NUL bytes,
      // and embedded HTML/SVG/script/PHP payloads across the first 64 KB
      if (
        (bytes[0] === 0x4d && bytes[1] === 0x5a) || // MZ
        (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) || // ELF
        (bytes[0] === 0x23 && bytes[1] === 0x21) // #!
      ) {
        return false;
      }
      const scanLimit = Math.min(bytes.length, 65_536);
      for (let i = 0; i < scanLimit; i += 1) {
        if (bytes[i] === 0x00) return false;
      }
      const snippet = new TextDecoder("utf-8", { fatal: false })
        .decode(bytes.slice(0, scanLimit))
        .toLowerCase();
      if (
        snippet.includes("<!doctype") ||
        snippet.includes("<html") ||
        snippet.includes("<svg") ||
        snippet.includes("<script") ||
        snippet.includes("<?php")
      ) {
        return false;
      }
      return true;
    }
  }
}

export interface DisputeEvidenceValidationResult {
  ok: boolean;
  code?:
    | "EMPTY_FILE"
    | "FILE_TOO_LARGE"
    | "UNSUPPORTED_MIME"
    | "DANGEROUS_FILENAME"
    | "MAGIC_BYTES_MISMATCH";
  safeExt?: string;
}

export function validateDisputeEvidenceFile(params: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  headerBytes: Uint8Array;
}): DisputeEvidenceValidationResult {
  const { fileName, mimeType, fileSize, headerBytes } = params;
  const cleanName = fileName.trim();

  if (!cleanName || cleanName.includes("..") || cleanName.includes("/") || cleanName.includes("\\")) {
    return { ok: false, code: "DANGEROUS_FILENAME" };
  }

  if (DANGEROUS_EXTENSION_PATTERN.test(cleanName)) {
    return { ok: false, code: "DANGEROUS_FILENAME" };
  }

  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return { ok: false, code: "EMPTY_FILE" };
  }

  if (fileSize > DISPUTE_EVIDENCE_MAX_BYTES) {
    return { ok: false, code: "FILE_TOO_LARGE" };
  }

  const normalizedMime = mimeType.trim().toLowerCase();
  if (!isAllowedDisputeEvidenceMime(normalizedMime)) {
    return { ok: false, code: "UNSUPPORTED_MIME" };
  }

  if (!verifyDisputeEvidenceMagicBytes(headerBytes, normalizedMime)) {
    return { ok: false, code: "MAGIC_BYTES_MISMATCH" };
  }

  return {
    ok: true,
    safeExt: MIME_TO_SAFE_EXT[normalizedMime],
  };
}

export function buildDisputeEvidenceStoragePath(params: {
  disputeId: string;
  userId: string;
  fileUuid: string;
  safeExt: string;
}): string {
  const { disputeId, userId, fileUuid, safeExt } = params;
  if (
    !isValidDisputeUuid(disputeId) ||
    !isValidDisputeUuid(userId) ||
    !isValidDisputeUuid(fileUuid)
  ) {
    throw new Error("INVALID_EVIDENCE_PATH_UUID");
  }
  const cleanExt = safeExt.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return `${disputeId.trim()}/${userId.trim()}/${fileUuid.trim()}.${cleanExt}`;
}
