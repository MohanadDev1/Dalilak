import crypto from "node:crypto";

import {
  ALLOWED_IDENTITY_MIME_TYPES,
  IDENTITY_ERROR_CODES,
  MAX_IDENTITY_FILE_SIZE_BYTES,
  MAX_IDENTITY_IMAGE_DIMENSION,
  MAX_IDENTITY_IMAGE_PIXELS,
  MIN_IDENTITY_FILE_SIZE_BYTES,
  type AllowedIdentityMimeType,
  type IdentityDocumentSide,
  type IdentityDocumentType,
  type IdentityErrorCode,
} from "../constants";

export interface DecodedImageDimensions {
  width: number;
  height: number;
}

export interface SanitizedIdentityImageResult {
  ok: true;
  sanitizedBytes: Uint8Array;
  mimeType: AllowedIdentityMimeType;
  fileName: string;
  fileSizeBytes: number;
  sha256Hash: string;
  width: number;
  height: number;
  metadataStripped: boolean;
  metadataChunksRemoved: number;
}

export interface RejectedIdentityImageResult {
  ok: false;
  code: IdentityErrorCode;
  reason: string;
}

export type InspectIdentityImageOutcome =
  | SanitizedIdentityImageResult
  | RejectedIdentityImageResult;

const DANGEROUS_PAYLOAD_SIGNATURES: readonly RegExp[] = [
  /<\s*script\b/i,
  /<\s*svg\b/i,
  /<\s*html\b/i,
  /<\s*iframe\b/i,
  /<\?php\b/i,
  /<!doctype\s+html/i,
  /javascript\s*:/i,
];

const DANGEROUS_DOUBLE_EXT_REGEX =
  /\.(?:php|phtml|js|mjs|cjs|ts|exe|dll|bat|cmd|sh|ps1|svg|html|htm|xhtml|xml)\b/i;

/**
 * Strictly detects the genuine binary image format from Magic Bytes alone.
 * Rejects PDFs, SVGs, HTML, executables, and spoofed files.
 */
export function detectIdentityImageMimeFromMagicBytes(
  bytes: Uint8Array,
): AllowedIdentityMimeType | null {
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Scans the header and tail segments of an uploaded buffer for script/polyglot
 * signatures (e.g., HTML/SVG/PHP appended to a JPEG/PNG header).
 */
export function containsDangerousPolyglotPayload(bytes: Uint8Array): boolean {
  const headSlice = bytes.subarray(0, Math.min(bytes.length, 4096));
  const tailStart = Math.max(0, bytes.length - 4096);
  const tailSlice = bytes.subarray(tailStart);

  const decoder = new TextDecoder("latin1");
  const headText = decoder.decode(headSlice);
  const tailText = tailStart > 0 ? decoder.decode(tailSlice) : "";

  return DANGEROUS_PAYLOAD_SIGNATURES.some(
    (re) => re.test(headText) || (tailText && re.test(tailText)),
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] ?? 0) << 24) >>> 0) +
    ((bytes[offset + 1] ?? 0) << 16) +
    ((bytes[offset + 2] ?? 0) << 8) +
    (bytes[offset + 3] ?? 0)
  );
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16)
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] ?? 0) +
    ((bytes[offset + 1] ?? 0) << 8) +
    ((bytes[offset + 2] ?? 0) << 16) +
    (((bytes[offset + 3] ?? 0) << 24) >>> 0)
  );
}

/**
 * Safely parses genuine pixel dimensions directly from PNG IHDR, JPEG SOF markers,
 * or WebP VP8/VP8L/VP8X headers without invoking unsafe native decoders.
 */
export function parseImageDimensions(
  bytes: Uint8Array,
  mimeType: AllowedIdentityMimeType,
): DecodedImageDimensions | null {
  if (mimeType === "image/png") {
    // PNG signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4) = 24 bytes
    if (bytes.length < 24) return null;
    const isIhdr =
      bytes[12] === 0x49 &&
      bytes[13] === 0x48 &&
      bytes[14] === 0x44 &&
      bytes[15] === 0x52;
    if (!isIhdr) return null;
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mimeType === "image/jpeg") {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
    let offset = 2;
    while (offset + 4 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset] ?? 0;
      offset += 1;

      // Standalone markers without length
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (marker === 0xda) {
        // Start of Scan reached before SOF
        break;
      }

      if (offset + 2 > bytes.length) break;
      const segLen = readUint16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) break;

      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && segLen >= 7) {
        const height = readUint16BE(bytes, offset + 3);
        const width = readUint16BE(bytes, offset + 5);
        return width > 0 && height > 0 ? { width, height } : null;
      }

      offset += segLen;
    }
    return null;
  }

  if (mimeType === "image/webp") {
    if (bytes.length < 30) return null;
    const chunkTag = String.fromCharCode(
      bytes[12] ?? 0,
      bytes[13] ?? 0,
      bytes[14] ?? 0,
      bytes[15] ?? 0,
    );

    if (chunkTag === "VP8X") {
      // Extended WebP: width-1 at 24..26 (24-bit LE), height-1 at 27..29 (24-bit LE)
      const width = readUint24LE(bytes, 24) + 1;
      const height = readUint24LE(bytes, 27) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }

    if (chunkTag === "VP8 " && bytes.length >= 30) {
      // Lossy WebP keyframe signature 9D 01 2A at bytes 23..25
      if (bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const rawW = (bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8);
        const rawH = (bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8);
        const width = rawW & 0x3fff;
        const height = rawH & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }

    if (chunkTag === "VP8L" && bytes.length >= 25) {
      if (bytes[20] === 0x2f) {
        const b1 = bytes[21] ?? 0;
        const b2 = bytes[22] ?? 0;
        const b3 = bytes[23] ?? 0;
        const b4 = bytes[24] ?? 0;
        const width = (b1 | ((b2 & 0x3f) << 8)) + 1;
        const height =
          (((b2 & 0xc0) >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)) + 1;
        return width > 0 && height > 0 ? { width, height } : null;
      }
    }

    return null;
  }

  return null;
}

/**
 * Strips EXIF/GPS/XMP/IPTC/comment metadata from JPEG, PNG, and WebP binaries
 * while preserving pixel image data intact.
 */
export function stripImageMetadata(
  bytes: Uint8Array,
  mimeType: AllowedIdentityMimeType,
): { bytes: Uint8Array; removedCount: number } {
  if (mimeType === "image/jpeg") {
    const chunks: Uint8Array[] = [bytes.subarray(0, 2)]; // SOI FF D8
    let offset = 2;
    let removedCount = 0;

    while (offset + 2 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        chunks.push(bytes.subarray(offset));
        break;
      }
      const markerStart = offset;
      while (offset < bytes.length && bytes[offset] === 0xff) {
        offset += 1;
      }
      if (offset >= bytes.length) break;
      const marker = bytes[offset] ?? 0;
      offset += 1;

      // SOS (0xDA) — rest of file is entropy-coded scan data until EOI
      if (marker === 0xda) {
        chunks.push(bytes.subarray(markerStart));
        break;
      }

      if (marker === 0xd9) {
        chunks.push(bytes.subarray(markerStart, offset));
        break;
      }

      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
        chunks.push(bytes.subarray(markerStart, offset));
        continue;
      }

      if (offset + 2 > bytes.length) break;
      const segLen = readUint16BE(bytes, offset);
      if (segLen < 2 || offset + segLen > bytes.length) {
        chunks.push(bytes.subarray(markerStart));
        break;
      }

      const segmentEnd = offset + segLen;

      // Strip APP1 (EXIF/XMP/GPS), APP2..APP15, and COM (0xFE) comments; keep APP0 (JFIF)
      const isStrippableMetadata =
        (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;

      if (isStrippableMetadata) {
        removedCount += 1;
      } else {
        chunks.push(bytes.subarray(markerStart, segmentEnd));
      }

      offset = segmentEnd;
    }

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return { bytes: out, removedCount };
  }

  if (mimeType === "image/png") {
    const KEEP_CHUNKS = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
    const chunks: Uint8Array[] = [bytes.subarray(0, 8)]; // 8-byte PNG signature
    let offset = 8;
    let removedCount = 0;

    while (offset + 12 <= bytes.length) {
      const dataLen = readUint32BE(bytes, offset);
      const totalChunkLen = 12 + dataLen;
      if (dataLen < 0 || offset + totalChunkLen > bytes.length) {
        break;
      }
      const chunkType = String.fromCharCode(
        bytes[offset + 4] ?? 0,
        bytes[offset + 5] ?? 0,
        bytes[offset + 6] ?? 0,
        bytes[offset + 7] ?? 0,
      );

      if (KEEP_CHUNKS.has(chunkType)) {
        chunks.push(bytes.subarray(offset, offset + totalChunkLen));
      } else {
        removedCount += 1;
      }

      offset += totalChunkLen;
      if (chunkType === "IEND") break;
    }

    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return { bytes: out, removedCount };
  }

  if (mimeType === "image/webp") {
    // Strip EXIF and XMP RIFF subchunks if present
    const STRIP_CHUNKS = new Set(["EXIF", "XMP "]);
    const subchunks: Uint8Array[] = [];
    let offset = 12;
    let removedCount = 0;

    while (offset + 8 <= bytes.length) {
      const tag = String.fromCharCode(
        bytes[offset] ?? 0,
        bytes[offset + 1] ?? 0,
        bytes[offset + 2] ?? 0,
        bytes[offset + 3] ?? 0,
      );
      const chunkSize = readUint32LE(bytes, offset + 4);
      const paddedSize = chunkSize + (chunkSize % 2);
      const end = offset + 8 + paddedSize;
      if (end > bytes.length) {
        break;
      }

      if (STRIP_CHUNKS.has(tag)) {
        removedCount += 1;
      } else {
        const slice = new Uint8Array(bytes.subarray(offset, end));
        // Clear EXIF (bit 3) and XMP (bit 2) flags in VP8X header byte 8
        if (tag === "VP8X" && slice.length >= 18) {
          slice[8] = (slice[8] ?? 0) & ~0x0c;
        }
        subchunks.push(slice);
      }

      offset = end;
    }

    if (removedCount === 0) {
      return { bytes, removedCount: 0 };
    }

    const payloadLen = subchunks.reduce((acc, c) => acc + c.length, 0);
    const riffSize = 4 + payloadLen; // "WEBP" + subchunks
    const out = new Uint8Array(12 + payloadLen);
    out.set(bytes.subarray(0, 12), 0);
    out[4] = riffSize & 0xff;
    out[5] = (riffSize >> 8) & 0xff;
    out[6] = (riffSize >> 16) & 0xff;
    out[7] = (riffSize >> 24) & 0xff;

    let pos = 12;
    for (const c of subchunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return { bytes: out, removedCount };
  }

  return { bytes, removedCount: 0 };
}

export function sanitizeIdentityFileName(
  rawName: string,
  fallbackSide: IdentityDocumentSide,
  extension: string,
): string {
  const base = rawName
    .replace(/^.*[\\/]/, "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .slice(0, 100);

  if (!base || DANGEROUS_DOUBLE_EXT_REGEX.test(base)) {
    return `identity_${fallbackSide}.${extension}`;
  }
  return base;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function computeSubmissionContentHash(
  documentType: IdentityDocumentType,
  sideHashes: readonly { side: IdentityDocumentSide; sha256: string }[],
): string {
  const canonical = [...sideHashes]
    .sort((a, b) => a.side.localeCompare(b.side))
    .map((item) => `${item.side}:${item.sha256}`)
    .join("|");

  return crypto
    .createHash("sha256")
    .update(`${documentType}|${canonical}`)
    .digest("hex");
}

/**
 * Full server-side security inspection & sanitization pipeline for an uploaded
 * identity document image:
 * 1. Enforces strict file size bounds (min & max).
 * 2. Detects actual binary format from Magic Bytes (ignores spoofed Content-Type).
 * 3. Rejects declared/actual MIME mismatch and unsupported types.
 * 4. Scans for polyglot/script payloads (`<script>`, `<svg>`, `<?php`, etc.).
 * 5. Safely parses genuine image dimensions and blocks decompression bombs.
 * 6. Strips EXIF, GPS, XMP, IPTC, and comment metadata.
 * 7. Computes SHA-256 digest of the sanitized image.
 */
export function inspectAndSanitizeIdentityImage(params: {
  bytes: Uint8Array;
  declaredMimeType: string;
  originalFileName: string;
  side: IdentityDocumentSide;
  minFileSizeBytes?: number;
}): InspectIdentityImageOutcome {
  const {
    bytes,
    declaredMimeType,
    originalFileName,
    side,
    minFileSizeBytes = MIN_IDENTITY_FILE_SIZE_BYTES,
  } = params;

  if (bytes.length === 0 || bytes.length < minFileSizeBytes) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.FILE_TOO_SMALL,
      reason: "Identity document image is empty or too small to be legible.",
    };
  }

  if (bytes.length > MAX_IDENTITY_FILE_SIZE_BYTES) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.FILE_TOO_LARGE,
      reason: "Identity document image exceeds the 5 MB limit.",
    };
  }

  if (DANGEROUS_DOUBLE_EXT_REGEX.test(originalFileName)) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "Suspicious executable or script extension rejected.",
    };
  }

  const normalizedDeclared = declaredMimeType.trim().toLowerCase();
  if (
    !(ALLOWED_IDENTITY_MIME_TYPES as readonly string[]).includes(
      normalizedDeclared,
    )
  ) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.INVALID_FILE_TYPE,
      reason: "Only JPG, PNG, and WebP identity document images are allowed.",
    };
  }

  const detectedMime = detectIdentityImageMimeFromMagicBytes(bytes);
  if (!detectedMime || detectedMime !== normalizedDeclared) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "File binary signature does not match the declared image format.",
    };
  }

  if (containsDangerousPolyglotPayload(bytes)) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "Embedded script or polyglot content detected in uploaded file.",
    };
  }

  const dims = parseImageDimensions(bytes, detectedMime);
  if (!dims) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "Could not safely decode valid image dimensions.",
    };
  }

  if (
    dims.width > MAX_IDENTITY_IMAGE_DIMENSION ||
    dims.height > MAX_IDENTITY_IMAGE_DIMENSION ||
    dims.width * dims.height > MAX_IDENTITY_IMAGE_PIXELS
  ) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "Image dimensions exceed safe decoding limits.",
    };
  }

  const stripped = stripImageMetadata(bytes, detectedMime);
  const sanitizedBytes = stripped.bytes;

  // Verify sanitized output still passes magic bytes & dimension decoding
  const verifiedMimeAfterStrip =
    detectIdentityImageMimeFromMagicBytes(sanitizedBytes);
  const verifiedDimsAfterStrip = verifiedMimeAfterStrip
    ? parseImageDimensions(sanitizedBytes, verifiedMimeAfterStrip)
    : null;

  if (!verifiedMimeAfterStrip || !verifiedDimsAfterStrip) {
    return {
      ok: false,
      code: IDENTITY_ERROR_CODES.MALICIOUS_FILE_DETECTED,
      reason: "Sanitized image failed structural integrity re-check.",
    };
  }

  const ext =
    detectedMime === "image/png"
      ? "png"
      : detectedMime === "image/webp"
        ? "webp"
        : "jpg";

  return {
    ok: true,
    sanitizedBytes,
    mimeType: detectedMime,
    fileName: sanitizeIdentityFileName(originalFileName, side, ext),
    fileSizeBytes: sanitizedBytes.length,
    sha256Hash: computeSha256Hex(sanitizedBytes),
    width: verifiedDimsAfterStrip.width,
    height: verifiedDimsAfterStrip.height,
    metadataStripped: true,
    metadataChunksRemoved: stripped.removedCount,
  };
}
