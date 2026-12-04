import type { OrderChatInitialData } from "./chat";
import type { RequestDeadlineSnapshot } from "./deadline";
import type { RequestDeliveriesData } from "./delivery";
import type { RequestDisputesData } from "./dispute";
import type {
  FinancialAgreementStatus,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  PaymentTimingOption,
  RequestPaymentCoordinationData,
} from "./payment";
import type { RequestStatus, RequestStatusHistoryItem } from "./request-status";
import type { Review } from "./review";

/**
 * Service Request Types (Tasks T-018 & T-019).
 *
 * Represents client requests submitted to service providers for
 * marketplace services, including status lifecycle and audit history.
 */

export type ServiceRequestStatus = RequestStatus;

export type ServiceRequestDeliveryType =
  | "in_person"
  | "remote"
  | "both";

export interface ServiceRequestServiceSummary {
  id: string;
  slug: string;
  title_ar: string;
  title_en: string | null;
  pricing_model: string;
  price_amount: number | null;
  currency_code: string;
  pricing_unit: string | null;
  cover_image_url?: string | null;
}

export interface ServiceRequestProviderSummary {
  id: string;
  slug: string;
  display_name: string;
  avatar_url?: string | null;
  headline_ar?: string | null;
  headline_en?: string | null;
  rating?: number | null;
  review_count?: number;
  phone?: string | null;
  contact_email?: string | null;
  is_phone_visible?: boolean;
  is_email_visible?: boolean;
}

export interface ServiceRequestCustomerSummary {
  id: string;
  full_name: string | null;
  avatar_url?: string | null;
  city?: string | null;
  area?: string | null;
  phone?: string | null;
  contact_email?: string | null;
  is_phone_visible?: boolean;
  is_email_visible?: boolean;
}

export interface ServiceRequest {
  id: string;
  customer_id: string;
  provider_id: string;
  service_id: string;
  description: string;
  location: string | null;
  delivery_type: ServiceRequestDeliveryType;
  status: ServiceRequestStatus;
  created_at: string;
  updated_at: string;
  agreed_amount?: number | null;
  agreed_currency?: PaymentCurrencyCode;
  payment_timing?: PaymentTimingOption;
  upfront_required_amount?: number;
  agreement_status?: FinancialAgreementStatus;
  agreement_version?: number;
  agreement_is_free?: boolean;
  agreement_approved_at?: string | null;
  completed_at?: string | null;
  completed_by?: string | null;
  current_delivery_id?: string | null;
  has_active_dispute?: boolean;
  evidence_preservation_hold?: boolean;
  active_dispute_id?: string | null;

  service?: ServiceRequestServiceSummary | null;
  provider?: ServiceRequestProviderSummary | null;
  customer?: ServiceRequestCustomerSummary | null;
  status_history?: RequestStatusHistoryItem[];
  payment_status?: OverallRequestPaymentStatus;
  payment_coordination?: RequestPaymentCoordinationData | null;
  deliveries_data?: RequestDeliveriesData | null;
  disputes_data?: RequestDisputesData | null;
  deadline_data?: RequestDeadlineSnapshot | null;
  chat_data?: OrderChatInitialData | null;
  unread_chat_count?: number;
  review?: Review | null;
}

export interface CreateServiceRequestInput {
  service_id: string;
  provider_id: string;
  description: string;
  location?: string | null;
  delivery_type: ServiceRequestDeliveryType;
}

export interface ServiceRequestValidationMessages {
  required: string;
  serviceRequired: string;
  providerRequired: string;
  descriptionRequired: string;
  descriptionMinLength: string;
  descriptionMaxLength: string;
  deliveryTypeRequired: string;
  locationRequired: string;
  selfRequestError: string;
  duplicateRequestError: string;
}
