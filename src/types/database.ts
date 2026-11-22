import type { Locale, PlatformRole } from "./index";
import type { AdminRoleRow } from "./admin";
import type { AdminAuditLogRow, UserAccountStatus } from "./admin-user";

/**
 * PostgreSQL ENUM contracts defined in `20261110000001_foundation_extensions_and_types.sql`.
 */
export type LocationLevel = "city" | "district";

export type ProviderVerificationStatus =
  | "unverified"
  | "pending"
  | "verified"
  | "rejected";

export type ServicePricingModel =
  | "fixed"
  | "hourly"
  | "starting_at"
  | "custom_quote";

export type ServiceDeliveryMode =
  | "onsite"
  | "remote"
  | "office"
  | "hybrid";

/**
 * Service publication workflow statuses (`20261110000009_services_management.sql`).
 * Strictly supports: Draft, Published, Inactive.
 */
export type ServicePublicationStatus = "draft" | "published" | "inactive";

/**
 * Provider-level service delivery preference (`20261110000007_provider_profile_management.sql`).
 * Supports strictly In-person, Remote, or Both.
 */
export type ProviderDeliveryPreference =
  | "in_person"
  | "remote"
  | "both";

/**
 * Planned Phase-2 ENUM contracts documented in `docs/DATABASE_SCHEMA.md`.
 */
export type SkillProficiencyLevel =
  | "intermediate"
  | "advanced"
  | "expert";

export type QualificationType =
  | "academic_degree"
  | "professional_license"
  | "certificate"
  | "training";

export type QualificationVerificationStatus =
  | "pending"
  | "verified"
  | "rejected";

export type ServiceRequestStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "in_progress"
  | "completed"
  | "cancelled";

export type ReportTargetType =
  | "provider"
  | "service"
  | "review"
  | "request";

export type ReportReasonCategory =
  | "inaccurate_credentials"
  | "inappropriate_content"
  | "spam_or_scam"
  | "harassment"
  | "other";

export type ReportStatus =
  | "open"
  | "under_review"
  | "resolved"
  | "dismissed";

export type NotificationType =
  | "request_received"
  | "request_status_changed"
  | "review_received"
  | "verification_updated"
  | "system_announcement";

/**
 * Foundation Table Row Types (`public.*`)
 */

export interface LocationRow {
  id: string;
  parent_id: string | null;
  level: LocationLevel;
  slug: string;
  name_ar: string;
  name_en: string;
  country_code: string;
  latitude: number | null;
  longitude: number | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProfileRow {
  id: string;
  full_name: string;
  email?: string | null;
  avatar_url: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  phone: string | null;
  contact_email: string | null;
  is_phone_visible: boolean;
  is_email_visible: boolean;
  location_id: string | null;
  role: PlatformRole;
  preferred_locale: Locale;
  is_active: boolean;
  account_status?: UserAccountStatus;
  suspended_at?: string | null;
  suspended_by?: string | null;
  suspension_reason?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Sanitized public projection view (`public.public_profiles`) that omits
 * sensitive user information (`phone`, `contact_email`, `role`, `preferred_locale`).
 */
export interface PublicProfileViewRow {
  id: string;
  full_name: string;
  avatar_url: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  location_id: string | null;
  created_at: string;
}

export interface CategoryRow {
  id: string;
  slug: string;
  name_ar: string;
  name_en: string;
  description_ar: string | null;
  description_en: string | null;
  icon_name: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SubcategoryRow {
  id: string;
  category_id: string;
  slug: string;
  name_ar: string;
  name_en: string;
  description_ar: string | null;
  description_en: string | null;
  icon_name: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProviderProfileRow {
  id: string;
  user_id: string;
  slug: string;
  display_name: string;
  headline_ar: string | null;
  headline_en: string | null;
  bio_ar: string | null;
  bio_en: string | null;
  primary_category_id: string | null;
  primary_specialization: string | null;
  skills: string[];
  experience_summary: string | null;
  city: string | null;
  area: string | null;
  delivery_preference: ProviderDeliveryPreference;
  location_id: string | null;
  years_of_experience: number;
  verification_status: ProviderVerificationStatus;
  verified_at: string | null;
  is_available: boolean;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export interface QualificationRow {
  id: string;
  provider_id: string;
  verified_by: string | null;
  title: string;
  institution_name: string;
  credential_type: QualificationType;
  issue_year: number | null;
  document_storage_path: string | null;
  document_file_name: string | null;
  verification_status: QualificationVerificationStatus;
  verified_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Sanitized public projection view (`public.public_qualifications`) that omits
 * private `document_storage_path` and `document_file_name`.
 */
export interface PublicQualificationViewRow {
  id: string;
  provider_id: string;
  title: string;
  institution_name: string;
  credential_type: QualificationType;
  issue_year: number | null;
  has_supporting_document: boolean;
  verification_status: QualificationVerificationStatus;
  verified_at: string | null;
  created_at: string;
}

export interface ServiceRow {
  id: string;
  provider_id: string;
  category_id: string;
  subcategory_id: string | null;
  location_id: string | null;
  slug: string;
  title_ar: string;
  title_en: string | null;
  description_ar: string;
  description_en: string | null;
  pricing_model: ServicePricingModel;
  price_amount: number | null;
  currency_code: string;
  pricing_unit: string | null;
  delivery_mode: ServiceDeliveryMode;
  delivery_type: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  cover_image_url: string | null;
  status: ServicePublicationStatus;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Portfolio items model documented in `docs/DATABASE_SCHEMA.md` Section 5.4.
 */
export interface PortfolioItemRow {
  id: string;
  provider_id: string;
  service_id: string | null;
  category_id: string | null;
  title_ar: string;
  title_en: string | null;
  description_ar: string;
  description_en: string | null;
  cover_image_url: string;
  project_url: string | null;
  completed_at: string | null;
  sort_order: number;
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Verified customer reviews model documented in `docs/DATABASE_SCHEMA.md` Section 5.6.
 */
export interface ReviewRow {
  id: string;
  service_request_id: string;
  reviewer_id: string;
  provider_id: string;
  service_id: string;
  rating: number;
  comment: string;
  provider_reply: string | null;
  provider_replied_at: string | null;
  is_visible: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Supabase Database Schema Type Map for Foundation Tables & Views.
 */
export interface Database {
  public: {
    Tables: {
      locations: {
        Row: LocationRow;
        Insert: Omit<
          LocationRow,
          "id" | "country_code" | "sort_order" | "is_active" | "created_at" | "updated_at"
        > & {
          id?: string;
          country_code?: string;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<LocationRow, "id" | "created_at">>;
      };
      profiles: {
        Row: ProfileRow;
        Insert: Omit<
          ProfileRow,
          | "bio"
          | "city"
          | "area"
          | "contact_email"
          | "is_phone_visible"
          | "is_email_visible"
          | "role"
          | "preferred_locale"
          | "is_active"
          | "created_at"
          | "updated_at"
        > & {
          bio?: string | null;
          city?: string | null;
          area?: string | null;
          contact_email?: string | null;
          is_phone_visible?: boolean;
          is_email_visible?: boolean;
          role?: PlatformRole;
          preferred_locale?: Locale;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<ProfileRow, "id" | "created_at">>;
      };
      categories: {
        Row: CategoryRow;
        Insert: Omit<
          CategoryRow,
          "id" | "sort_order" | "is_active" | "created_at" | "updated_at"
        > & {
          id?: string;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<CategoryRow, "id" | "created_at">>;
      };
      subcategories: {
        Row: SubcategoryRow;
        Insert: Omit<
          SubcategoryRow,
          "id" | "icon_name" | "sort_order" | "is_active" | "created_at" | "updated_at"
        > & {
          id?: string;
          icon_name?: string | null;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<SubcategoryRow, "id" | "created_at">>;
      };
      provider_profiles: {
        Row: ProviderProfileRow;
        Insert: Omit<
          ProviderProfileRow,
          | "id"
          | "primary_specialization"
          | "skills"
          | "experience_summary"
          | "city"
          | "area"
          | "delivery_preference"
          | "years_of_experience"
          | "verification_status"
          | "verified_at"
          | "is_available"
          | "is_published"
          | "created_at"
          | "updated_at"
        > & {
          id?: string;
          primary_specialization?: string | null;
          skills?: string[];
          experience_summary?: string | null;
          city?: string | null;
          area?: string | null;
          delivery_preference?: ProviderDeliveryPreference;
          years_of_experience?: number;
          verification_status?: ProviderVerificationStatus;
          verified_at?: string | null;
          is_available?: boolean;
          is_published?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<ProviderProfileRow, "id" | "user_id" | "created_at">>;
      };
      qualifications: {
        Row: QualificationRow;
        Insert: Omit<
          QualificationRow,
          | "id"
          | "verified_by"
          | "credential_type"
          | "issue_year"
          | "document_storage_path"
          | "document_file_name"
          | "verification_status"
          | "verified_at"
          | "created_at"
          | "updated_at"
        > & {
          id?: string;
          verified_by?: string | null;
          credential_type?: QualificationType;
          issue_year?: number | null;
          document_storage_path?: string | null;
          document_file_name?: string | null;
          verification_status?: QualificationVerificationStatus;
          verified_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<QualificationRow, "id" | "provider_id" | "created_at">>;
      };
      services: {
        Row: ServiceRow;
        Insert: Omit<
          ServiceRow,
          | "id"
          | "pricing_model"
          | "currency_code"
          | "pricing_unit"
          | "delivery_mode"
          | "delivery_type"
          | "city"
          | "area"
          | "cover_image_url"
          | "status"
          | "is_active"
          | "created_at"
          | "updated_at"
        > & {
          id?: string;
          pricing_model?: ServicePricingModel;
          currency_code?: string;
          pricing_unit?: string | null;
          delivery_mode?: ServiceDeliveryMode;
          delivery_type?: ProviderDeliveryPreference;
          city?: string | null;
          area?: string | null;
          cover_image_url?: string | null;
          status?: ServicePublicationStatus;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<ServiceRow, "id" | "provider_id" | "created_at">>;
      };
      portfolio_items: {
        Row: PortfolioItemRow;
        Insert: Omit<
          PortfolioItemRow,
          "id" | "sort_order" | "is_published" | "created_at" | "updated_at"
        > & {
          id?: string;
          sort_order?: number;
          is_published?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<PortfolioItemRow, "id" | "provider_id" | "created_at">
        >;
      };
      reviews: {
        Row: ReviewRow;
        Insert: Omit<
          ReviewRow,
          | "id"
          | "provider_reply"
          | "provider_replied_at"
          | "is_visible"
          | "created_at"
          | "updated_at"
        > & {
          id?: string;
          provider_reply?: string | null;
          provider_replied_at?: string | null;
          is_visible?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Omit<
            ReviewRow,
            | "id"
            | "service_request_id"
            | "reviewer_id"
            | "provider_id"
            | "service_id"
            | "created_at"
          >
        >;
      };
      admin_roles: {
        Row: AdminRoleRow;
        Insert: Omit<AdminRoleRow, "id" | "created_at" | "updated_at"> & {
          id?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Omit<AdminRoleRow, "id" | "user_id" | "created_at">>;
      };
      admin_audit_logs: {
        Row: AdminAuditLogRow;
        Insert: Omit<AdminAuditLogRow, "id" | "created_at"> & {
          id?: string;
          created_at?: string;
        };
        Update: Partial<Omit<AdminAuditLogRow, "id" | "created_at">>;
        Relationships: [];
      };
    };
    Views: {
      public_profiles: {
        Row: PublicProfileViewRow;
      };
      public_qualifications: {
        Row: PublicQualificationViewRow;
      };
    };
    Enums: {
      platform_role: PlatformRole;
      location_level: LocationLevel;
      provider_verification_status: ProviderVerificationStatus;
      provider_delivery_preference: ProviderDeliveryPreference;
      qualification_type: QualificationType;
      qualification_verification_status: QualificationVerificationStatus;
      service_pricing_model: ServicePricingModel;
      service_delivery_mode: ServiceDeliveryMode;
      service_publication_status: ServicePublicationStatus;
    };
  };
}
