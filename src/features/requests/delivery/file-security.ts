import { createHash } from "node:crypto";

import type { AllowedDeliveryMimeType } from "@/types/delivery";
import {
  DELIVERY_ALLOWED_MIME_TYPES,
  DELIVERY_BLOCKED_EXTENSIONS,
  DELIVERY_ERROR_CODES,
  DELIVERY_EXTENSION_TO_MIME,
  DELIVERY_MAX_FILE_SIZE_BYTES,
} from "./constants";

const OOXML_MIMES: ReadonlySet<AllowedDeliveryMimeType> = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

/**
 * Checks whether a filename ends with or embeds any dangerous/scriptable extension
 * (blocks `.html`, `.svg`, `.exe`, `.sh`, `.php`, `.js`, and double-extension attacks).
 */
export function hasBlockedFileExtension(fileName: string): boolean {
  const clean = fileName.trim().toLowerCase();
  if (!clean || clean.includes("\0") || clean.includes("/") || clean.includes("\\")) {
    return true;
  }

  const segments = clean.split(".").filter(Boolean);
  if (segments.length < 2) {
    return false;
  }

  // Inspect final extension and immediately preceding extension for double-ext spoofing
  const lastExt = segments[segments.length - 1] ?? "";
  if (DELIVERY_BLOCKED_EXTENSIONS.has(lastExt)) {
    return true;
  }

  if (segments.length >= 3) {
    const secondLastExt = segments[segments.length - 2] ?? "";
    if (DELIVERY_BLOCKED_EXTENSIONS.has(secondLastExt)) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts the normalized lowercase extension from a filename (without leading dot).
 */
export function extractFileExtension(fileName: string): string | null {
  const clean = fileName.trim().toLowerCase();
  const idx = clean.lastIndexOf(".");
  if (idx <= 0 || idx === clean.length - 1) return null;
  return clean.slice(idx + 1);
}

/**
 * Resolves and validates a delivery file's canonical allowlisted MIME type,
 * file size, and filename extension consistency before binary header inspection.
 */
export function validateDeliveryFileMetadata(file: {
  name: string;
  type: string;
  size: number;
}):
  | { valid: true; mimeType: AllowedDeliveryMimeType; extension: string }
  | { valid: false; code: string } {
  if (!file.name || hasBlockedFileExtension(file.name)) {
    return { valid: false, code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE };
  }

  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > DELIVERY_MAX_FILE_SIZE_BYTES) {
    return { valid: false, code: DELIVERY_ERROR_CODES.FILE_TOO_LARGE };
  }

  const ext = extractFileExtension(file.name);
  if (!ext || !(ext in DELIVERY_EXTENSION_TO_MIME)) {
    return { valid: false, code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE };
  }

  const expectedMimeFromExt = DELIVERY_EXTENSION_TO_MIME[ext];
  if (!expectedMimeFromExt) {
    return { valid: false, code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE };
  }
  let normalizedMime = file.type.trim().toLowerCase();

  // Normalize common browser aliases for ZIP archives
  if (
    normalizedMime === "application/x-zip-compressed" ||
    normalizedMime === "multipart/x-zip"
  ) {
    normalizedMime = "application/zip";
  }

  // Some browsers send empty or `application/octet-stream` for `.docx`/`.zip`/`.txt`
  if (!normalizedMime || normalizedMime === "application/octet-stream") {
    normalizedMime = expectedMimeFromExt;
  }

  if (
    !(DELIVERY_ALLOWED_MIME_TYPES as readonly string[]).includes(normalizedMime)
  ) {
    return { valid: false, code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE };
  }

  // Require extension & MIME to agree (prevents claiming `foo.txt` is `application/pdf`, etc.)
  if (normalizedMime !== expectedMimeFromExt) {
    return { valid: false, code: DELIVERY_ERROR_CODES.INVALID_FILE_TYPE };
  }

  return {
    valid: true,
    mimeType: normalizedMime as AllowedDeliveryMimeType,
    extension: ext === "jpeg" ? "jpg" : ext,
  };
}

/**
 * Detects dangerous executable or script binary signatures that must NEVER
 * pass regardless of declared MIME type.
 */
function hasDangerousBinaryHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;

  // Windows PE / DOS executable (`MZ`)
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;

  // Linux ELF (`\x7fELF`)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true;
  }

  // Mach-O 32/64-bit executables
  if (
    bytes.length >= 4 &&
    ((bytes[0] === 0xfe && bytes[1] === 0xed && bytes[2] === 0xfa && (bytes[3] === 0xce || bytes[3] === 0xcf)) ||
      ((bytes[0] === 0xce || bytes[0] === 0xcf) && bytes[1] === 0xfa && bytes[2] === 0xed && bytes[3] === 0xfe))
  ) {
    return true;
  }

  // Unix shell script shebang (`#!`)
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true;

  return false;
}

/**
 * Checks whether a buffer contains an ASCII substring (used to verify OOXML
 * `[Content_Types].xml` entries inside ZIP-based Office files).
 */
function bytesContainAscii(bytes: Uint8Array, needle: string): boolean {
  if (needle.length === 0 || bytes.length < needle.length) return false;
  const searchLimit = Math.min(bytes.length, 256 * 1024);
  const firstCode = needle.charCodeAt(0);
  outer: for (let i = 0; i <= searchLimit - needle.length; i++) {
    if (bytes[i] !== firstCode) continue;
    for (let j = 1; j < needle.length; j++) {
      if (bytes[i + j] !== needle.charCodeAt(j)) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

/**
 * Server-side binary Magic Bytes verification for private delivery files.
 * Never trusts client-supplied MIME headers or file extensions alone.
 */
export function verifyDeliveryFileMagicBytes(
  bytes: Uint8Array,
  expectedMimeType: AllowedDeliveryMimeType,
): boolean {
  if (bytes.length === 0 || hasDangerousBinaryHeader(bytes)) {
    return false;
  }

  if (expectedMimeType === "image/jpeg") {
    return (
      bytes.length >= 4 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  if (expectedMimeType === "image/png") {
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
  }

  if (expectedMimeType === "image/webp") {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && // R
      bytes[1] === 0x49 && // I
      bytes[2] === 0x46 && // F
      bytes[3] === 0x46 && // F
      bytes[8] === 0x57 && // W
      bytes[9] === 0x45 && // E
      bytes[10] === 0x42 && // B
      bytes[11] === 0x50 // P
    );
  }

  if (expectedMimeType === "application/pdf") {
    return (
      bytes.length >= 5 &&
      bytes[0] === 0x25 && // %
      bytes[1] === 0x50 && // P
      bytes[2] === 0x44 && // D
      bytes[3] === 0x46 && // F
      bytes[4] === 0x2d // -
    );
  }

  if (expectedMimeType === "application/zip" || OOXML_MIMES.has(expectedMimeType)) {
    const isPkZip =
      bytes.length >= 4 &&
      bytes[0] === 0x50 && // P
      bytes[1] === 0x4b && // K
      ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
        (bytes[2] === 0x05 && bytes[3] === 0x06));

    if (!isPkZip) return false;

    if (OOXML_MIMES.has(expectedMimeType)) {
      return bytesContainAscii(bytes, "[Content_Types].xml");
    }

    return true;
  }

  if (expectedMimeType === "text/plain") {
    // Reject binary NUL bytes
    const inspectLen = Math.min(bytes.length, 64 * 1024);
    for (let i = 0; i < inspectLen; i++) {
      if (bytes[i] === 0x00) return false;
    }

    // Validate strict UTF-8 & reject embedded HTML/SVG/script/PHP payloads
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, inspectLen),
      );
      const lowered = text.toLowerCase();
      if (
        lowered.includes("<!doctype html") ||
        lowered.includes("<html") ||
        lowered.includes("<script") ||
        lowered.includes("<svg") ||
        lowered.includes("<?php") ||
        lowered.includes("javascript:")
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Computes a lowercase hex SHA-256 integrity hash for a delivery file buffer.
 */
export function computeDeliveryFileSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Sanitizes a user-supplied filename for database display metadata only.
 * Actual Supabase Storage paths ALWAYS use server-generated UUIDs.
 */
export function sanitizeDeliveryFileName(
  rawName: string,
  fallbackExtension: string,
): string {
  const cleaned = rawName
    .trim()
    .replace(/[/\\]/g, "_")
    .replace(/[^\w.\-\u0600-\u06FF\s]/g, "_")
    .replace(/\.{2,}/g, ".")
    .slice(0, 160);

  return cleaned.length > 0 ? cleaned : `delivery.${fallbackExtension}`;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");

  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "::"
  ) {
    return true;
  }

  // Block bare IPv4 literals (including RFC1918, loopback, link-local, metadata 169.254.169.254)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return true;
  }

  // Block bare IPv6 literals
  if (host.includes(":")) {
    return true;
  }

  // Require at least one dot and a valid alphabetic TLD (>= 2 chars)
  const parts = host.split(".");
  if (parts.length < 2) return true;
  const tld = parts[parts.length - 1] ?? "";
  if (!/^[a-z]{2,24}$/.test(tld)) return true;

  return false;
}

/**
 * Strictly validates an external delivery link (e.g. Figma, Google Drive, GitHub).
 * Allows ONLY public `https://` URLs with no embedded credentials, no dangerous
 * protocols (`javascript:`, `data:`, `file:`, `http:`), and no private/local hosts.
 */
export function validateDeliveryExternalUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl: string | null;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 500 || /[\s<>"'`]/.test(trimmed)) {
    return { valid: false, normalizedUrl: null };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return { valid: false, normalizedUrl: null };
    }
    if (parsed.username || parsed.password) {
      return { valid: false, normalizedUrl: null };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return { valid: false, normalizedUrl: null };
    }
    return { valid: true, normalizedUrl: parsed.toString() };
  } catch {
    return { valid: false, normalizedUrl: null };
  }
}
