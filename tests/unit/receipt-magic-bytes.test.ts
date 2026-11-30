import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  deriveOverallPaymentStatus,
  verifyReceiptFileMagicBytes,
} from "@/features/payments/utils";

function makeBytes(prefix: readonly number[], totalLength = 16): Uint8Array {
  const bytes = new Uint8Array(totalLength);
  prefix.forEach((value, idx) => {
    bytes[idx] = value;
  });
  return bytes;
}

describe("verifyReceiptFileMagicBytes", () => {
  it("accepts valid JPEG, PNG, WebP, and PDF binary headers", () => {
    // JPEG: FF D8 FF
    const jpeg = makeBytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    assert.equal(verifyReceiptFileMagicBytes(jpeg, "image/jpeg"), true);

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    const png = makeBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(verifyReceiptFileMagicBytes(png, "image/png"), true);

    // WebP: RIFF....WEBP
    const webp = makeBytes([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    assert.equal(verifyReceiptFileMagicBytes(webp, "image/webp"), true);

    // PDF: %PDF-1.7
    const pdf = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n");
    assert.equal(verifyReceiptFileMagicBytes(pdf, "application/pdf"), true);
  });

  it("rejects spoofed HTML/text files disguised as images or PDFs", () => {
    const htmlPayload = new TextEncoder().encode(
      "<!DOCTYPE html><script>alert(1)</script>",
    );
    assert.equal(verifyReceiptFileMagicBytes(htmlPayload, "image/png"), false);
    assert.equal(verifyReceiptFileMagicBytes(htmlPayload, "image/jpeg"), false);
    assert.equal(verifyReceiptFileMagicBytes(htmlPayload, "image/webp"), false);
    assert.equal(
      verifyReceiptFileMagicBytes(htmlPayload, "application/pdf"),
      false,
    );
  });

  it("rejects MIME mismatches, non-WebP RIFF containers, and truncated files", () => {
    const png = makeBytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(verifyReceiptFileMagicBytes(png, "image/jpeg"), false);
    assert.equal(verifyReceiptFileMagicBytes(png, "application/pdf"), false);

    // RIFF....WAVE (WAV audio, not WebP)
    const wav = makeBytes([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
    ]);
    assert.equal(verifyReceiptFileMagicBytes(wav, "image/webp"), false);

    // Truncated (< 12 bytes)
    const shortPdf = new TextEncoder().encode("%PDF-1.7");
    assert.equal(verifyReceiptFileMagicBytes(shortPdf, "application/pdf"), false);
  });
});

describe("deriveOverallPaymentStatus", () => {
  it("computes independent payment status across receipt lifecycles", () => {
    assert.equal(deriveOverallPaymentStatus([]), "not_uploaded");

    assert.equal(
      deriveOverallPaymentStatus([
        { status: "rejected", createdAt: "2026-11-28T10:00:00Z" },
        { status: "pending_review", createdAt: "2026-11-29T10:00:00Z" },
      ]),
      "pending_review",
    );

    assert.equal(
      deriveOverallPaymentStatus([
        { status: "confirmed", createdAt: "2026-11-28T10:00:00Z" },
        { status: "rejected", createdAt: "2026-11-29T10:00:00Z" },
      ]),
      "rejected",
    );

    assert.equal(
      deriveOverallPaymentStatus([
        { status: "rejected", createdAt: "2026-11-28T10:00:00Z" },
        { status: "confirmed", createdAt: "2026-11-29T10:00:00Z" },
      ]),
      "confirmed",
    );
  });
});
