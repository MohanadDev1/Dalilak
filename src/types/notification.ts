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
  | "request_delivered"
  | "delivery_revision_requested"
  | "delivery_confirmed"
  | "request_completed"
  | "request_cancelled"
  | "request_auto_cancelled"
  | "request_status_changed"
  | "payment_receipt_uploaded"
  | "payment_confirmed"
  | "payment_rejected"
  | "payment_terms_updated"
  | "agreement_approved"
  | "order_message_for_customer"
  | "order_message_for_provider"
  | "dispute_opened_for_customer"
  | "dispute_opened_for_provider"
  | "dispute_resolved_for_customer"
  | "dispute_resolved_for_provider"
  | "dispute_response_for_customer"
  | "dispute_response_for_provider"
  | "dispute_appeal_for_customer"
  | "dispute_appeal_for_provider"
  | "dispute_queue_alert_for_admin"
  | "safety_report_updated"
  | "deadline_reminder_for_customer"
  | "deadline_reminder_for_provider"
  | "deadline_overdue_for_customer"
  | "deadline_overdue_for_provider"
  | "deadline_extension_for_customer"
  | "deadline_extension_for_provider"
  | "trust_violation_finalized"
  | "trust_restriction_started"
  | "trust_restriction_expired"
  | "trust_appeal_resolved"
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

  if (
    notification.type === "trust_violation_finalized" ||
    notification.type === "trust_restriction_started" ||
    notification.type === "trust_restriction_expired" ||
    notification.type === "trust_appeal_resolved"
  ) {
    return "/customer/trust-center";
  }

  if (notification.type === "system_announcement") {
    return null;
  }

  if (!notification.related_entity_id) {
    return null;
  }

  const id = encodeURIComponent(notification.related_entity_id);

  if (notification.type === "order_message_for_provider") {
    return `/provider/requests/${id}#order-chat-panel`;
  }

  if (notification.type === "order_message_for_customer") {
    return `/customer/requests/${id}#order-chat-panel`;
  }

  if (notification.type === "dispute_queue_alert_for_admin") {
    return `/admin/disputes/${id}`;
  }

  if (notification.type === "safety_report_updated") {
    return "/account";
  }

  if (
    notification.type === "request_received" ||
    notification.type === "request_cancelled" ||
    notification.type === "payment_receipt_uploaded" ||
    notification.type === "agreement_approved" ||
    notification.type === "delivery_revision_requested" ||
    notification.type === "delivery_confirmed" ||
    notification.type === "dispute_opened_for_provider" ||
    notification.type === "dispute_resolved_for_provider" ||
    notification.type === "dispute_response_for_provider" ||
    notification.type === "dispute_appeal_for_provider" ||
    notification.type === "deadline_reminder_for_provider" ||
    notification.type === "deadline_overdue_for_provider" ||
    notification.type === "deadline_extension_for_provider" ||
    notification.type === "review_received"
  ) {
    return `/provider/requests/${id}`;
  }

  return `/customer/requests/${id}`;
}
