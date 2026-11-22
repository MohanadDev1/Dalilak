/**
 * Reviews and Ratings Types (Task T-017).
 *
 * Models verified customer reviews and star ratings tied to
 * service providers and completed service requests.
 */

export interface ReviewCustomerProfile {
  id?: string;
  full_name?: string | null;
  avatar_url?: string | null;
}

export interface Review {
  id: string;
  customer_id: string;
  provider_id: string;
  service_request_id: string | null;
  rating: number; // 1 to 5 integer
  comment: string;
  is_visible?: boolean;
  created_at: string;
  updated_at: string;
  customer?: ReviewCustomerProfile | null;
}

export interface ReviewSummary {
  averageRating: number;
  totalReviews: number;
  ratingDistribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

export interface CreateReviewInput {
  provider_id: string;
  service_request_id?: string | null;
  rating: number;
  comment: string;
}

export interface UpdateReviewInput {
  rating?: number;
  comment?: string;
}

export interface ReviewValidationMessages {
  required: string;
  ratingRequired: string;
  ratingRange: string;
  commentRequired: string;
  commentMinLength: string;
  commentMaxLength: string;
  selfReviewPrevented: string;
  duplicateReviewPrevented: string;
  unverifiedRequest: string;
}
