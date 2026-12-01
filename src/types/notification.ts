/**
 * In-App Notification Types (Task T-020).
 *
 * Represents recipient-scoped marketplace notifications for service request
 * lifecycle events without exposing sensitive personal information.
 */

export type NotificationEventType =
  | "request_received"
  | "request_accepted"
  | "request_rejected"
  | "request_in_progress"
  | "request_completed"
  | "request_cancelled"
  | "request_auto_cancelled"
  | "request_status_changed"
  | "payment_receipt_uploaded"
  | "payment_confirmed"
  | "payment_rejected"
  | "payment_terms_updated"
  | "review_received"
  | "verification_updated"
  | "system_announcement";

export interface NotificationItem {
  id: string;
  recipient_id: string;
  type: NotificationEventType | string;
  title: string;
  message: string;
  related_entity_id: string | null;
  is_read: boolean;
  created_at: string;
}

export interface CreateNotificationInput {
  recipient_id: string;
  type: NotificationEventType;
  title: string;
  message: string;
  related_entity_id?: string | null;
}

export interface NotificationsSummary {
  notifications: NotificationItem[];
  unreadCount: number;
}

/**
 * Resolves the destination path for a notification linked to a service request.
 *
 * - `request_received`, `request_cancelled`, `payment_receipt_uploaded`, and
 *   `review_received` target the provider's request view.
 * - `request_accepted`, `request_rejected`, `request_in_progress`, `request_completed`,
 *   `request_auto_cancelled`, and `request_status_changed` target the customer's request view.
 */
export function resolveNotificationHref(
  notification: Pick<NotificationItem, "type" | "related_entity_id">,
): string | null {
  if (notification.type === "verification_updated") {
    return "/provider/dashboard";
  }

  if (notification.type === "system_announcement") {
    return null;
  }

  if (!notification.related_entity_id) {
    return null;
  }

  const id = encodeURIComponent(notification.related_entity_id);

  if (
    notification.type === "request_received" ||
    notification.type === "request_cancelled" ||
    notification.type === "payment_receipt_uploaded" ||
    notification.type === "review_received"
  ) {
    return `/provider/requests/${id}`;
  }

  return `/customer/requests/${id}`;
}
