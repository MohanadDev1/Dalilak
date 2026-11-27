import type {
  OverallRequestPaymentStatus,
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

  service?: ServiceRequestServiceSummary | null;
  provider?: ServiceRequestProviderSummary | null;
  customer?: ServiceRequestCustomerSummary | null;
  status_history?: RequestStatusHistoryItem[];
  payment_status?: OverallRequestPaymentStatus;
  payment_coordination?: RequestPaymentCoordinationData | null;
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
