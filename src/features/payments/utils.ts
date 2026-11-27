import { verifySupportingDocumentMagicBytes } from "@/features/providers/utils";
import type { Locale } from "@/types";
import type {
  AllowedReceiptMimeType,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  PaymentReceiptItem,
} from "./types";

/**
 * Verifies the actual binary header (magic bytes) of a transfer receipt upload
 * (`image/jpeg`, `image/png`, `image/webp`, or `application/pdf`).
 */
export function verifyReceiptFileMagicBytes(
  bytes: Uint8Array,
  expectedMimeType: AllowedReceiptMimeType,
): boolean {
  return verifySupportingDocumentMagicBytes(bytes, expectedMimeType);
}

/**
 * Computes the independent request-level payment status from its transfer receipts
 * (sorted newest-first or arbitrary order):
 * - `not_uploaded`: No receipts submitted yet.
 * - `pending_review`: At least one receipt is awaiting provider review.
 * - `rejected`: Latest submitted receipt was rejected and no confirmed/pending receipt supersedes it.
 * - `confirmed`: At least one receipt has been confirmed by the provider (and none currently pending/latest rejected).
 */
export function deriveOverallPaymentStatus(
  receipts: readonly Pick<PaymentReceiptItem, "status" | "createdAt">[],
): OverallRequestPaymentStatus {
  if (receipts.length === 0) {
    return "not_uploaded";
  }

  const sortedNewestFirst = [...receipts].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  if (sortedNewestFirst.some((r) => r.status === "pending_review")) {
    return "pending_review";
  }

  const latest = sortedNewestFirst[0];
  if (latest?.status === "rejected") {
    return "rejected";
  }

  if (sortedNewestFirst.some((r) => r.status === "confirmed")) {
    return "confirmed";
  }

  return "rejected";
}

/**
 * Formats a local monetary amount cleanly in Arabic or English without fabricated symbols.
 */
export function formatTransferAmount(
  amount: number,
  currencyCode: PaymentCurrencyCode | string,
  locale: Locale,
): string {
  const safeCurrency = (currencyCode || "YER").toUpperCase();
  const formattedNumber = new Intl.NumberFormat(
    locale === "ar" ? "ar-YE" : "en-US",
    {
      maximumFractionDigits: 2,
    },
  ).format(amount);

  if (locale === "ar") {
    const unitLabel =
      safeCurrency === "YER"
        ? "ر.ي"
        : safeCurrency === "SAR"
          ? "ر.س"
          : safeCurrency === "USD"
            ? "دولار"
            : safeCurrency;
    return `${formattedNumber} ${unitLabel}`;
  }

  return `${formattedNumber} ${safeCurrency}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
