/**
 * Work Delivery & Receipt Confirmation Types (WP-01).
 *
 * Represents immutable versioned deliveries submitted by assigned providers,
 * private delivery file metadata (never exposing raw `storage_path` to clients),
 * customer revision feedback, and explicit delivery acceptance.
 */

export type DeliveryMode =
  | "digital_files"
  | "external_links"
  | "in_person_proof"
  | "mixed";

export type DeliveryReviewStatus =
  | "pending_review"
  | "revision_requested"
  | "accepted";

export type AllowedDeliveryMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf"
  | "application/zip"
  | "text/plain"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  | "application/vnd.openxmlformats-officedocument.presentationml.presentation";

export interface DeliveryExternalLink {
  label: string;
  url: string;
}

/**
 * Sanitized delivery file DTO — intentionally omits private `storage_path`.
 * Access to binary payloads happens exclusively via short-lived server-verified
 * Signed URLs (`getDeliveryFileSignedUrlAction`).
 */
export interface RequestDeliveryFileItem {
  id: string;
  deliveryId: string;
  requestId: string;
  fileName: string;
  mimeType: AllowedDeliveryMimeType | string;
  fileSize: number;
  createdAt: string;
}

export interface RequestDeliveryItem {
  id: string;
  requestId: string;
  providerId: string;
  submittedBy: string;
  submittedByName: string | null;
  versionNumber: number;
  deliveryMode: DeliveryMode;
  summary: string;
  completionProofNote: string | null;
  externalLinks: readonly DeliveryExternalLink[];
  reviewStatus: DeliveryReviewStatus;
  customerFeedback: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  files: readonly RequestDeliveryFileItem[];
}

export interface RequestDeliveriesData {
  requestId: string;
  currentDeliveryId: string | null;
  deliveries: readonly RequestDeliveryItem[];
  totalUploadedBytes: number;
  maxRequestBytes: number;
}

export interface RequestRevisionInput {
  requestId: string;
  deliveryId: string;
  reason: string;
}

export interface ConfirmDeliveryInput {
  requestId: string;
  deliveryId: string;
}
