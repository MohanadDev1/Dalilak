# Database Schema & Security Architecture — Dalilak

## 1. Overview & Architectural Scope

Dalilak runs on **PostgreSQL 15+** via **Supabase** with **18 RLS-enabled base tables**, **2 security-invoker public projection views**, **9 PostgreSQL ENUM types**, **5 Supabase Storage buckets**, and **15 domain RPC/helper functions**, implemented across **26 chronological migrations** (`supabase/migrations/20261110000001_*.sql` through `20261128000035_*.sql`).

Live TypeScript contracts matching this exact schema live in [`src/types/database.ts`](../src/types/database.ts).
Visual Entity-Relationship Diagrams and the foreign-key integrity matrix live in [`docs/ERD.md`](./ERD.md).

---

## 2. Database Naming Conventions

| Database Object | Convention | Examples |
|---|---|---|
| **Tables** | `snake_case`, plural nouns | `profiles`, `provider_profiles`, `service_requests`, `payment_receipts` |
| **Views** | `snake_case`, descriptive plural nouns | `public_profiles`, `public_qualifications` |
| **Columns** | `snake_case`, singular | `full_name`, `years_of_experience`, `price_amount`, `transferred_amount` |
| **Bilingual Columns** | `<attribute>_ar` / `<attribute>_en` | `name_ar`, `name_en`, `title_ar`, `title_en` |
| **Booleans** | Prefixed with `is_` or `has_` | `is_active`, `is_published`, `is_available`, `has_supporting_document` |
| **Timestamps** | `<event>_at` (`timestamptz`, UTC) | `created_at`, `updated_at`, `verified_at`, `reviewed_at`, `suspended_at` |
| **Primary Keys** | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()` | Except `profiles.id` (`REFERENCES auth.users(id)`) |
| **Foreign Keys** | `fk_<table>_<target>` | `fk_services_subcategory_category`, `fk_payment_receipts_request` |
| **RLS Policies** | `<table>_<operation>_<rule>` | Uses `(select auth.uid())` InitPlan wrapper (Migration `035`) |

---

## 3. Core Data Rules & Normalization Principles

1. **Single Account, Dual Mode**: Every user has exactly one `public.profiles` row (`id = auth.users.id`) provisioned via `on_auth_user_created`. Acting as a Service Provider adds an optional 1:1 row in `public.provider_profiles` (`user_id UNIQUE`) without duplicating general profile fields or creating a second login.
2. **Composite Category/Subcategory Integrity**: `public.subcategories` enforces `UNIQUE (id, category_id)` and `public.services` enforces composite FK `(subcategory_id, category_id) -> subcategories(id, category_id)`, preventing cross-category subcategory mismatches.
3. **Zero Fabricated/Stale Aggregate Columns**: Provider `average_rating` and `review_count` are computed dynamically inside PostgreSQL from visible `public.reviews` rows (including inside `public.search_marketplace`).
4. **Fail-Closed Privacy & Suspension**: Sensitive user fields (`phone`, `contact_email`, `role`, `account_status`) and private storage paths (`document_storage_path`, `receipt_storage_path`) are never exposed via public table reads; suspended users (`is_active = false`) are blocked across middleware, Server Actions, Auth callbacks, and Storage RLS.

---

## 4. PostgreSQL Enumerations (9 Active ENUMs)

| Enum Name | Values | Used By |
|---|---|---|
| `platform_role` | `'user'`, `'moderator'`, `'admin'` | `profiles.role` |
| `location_level` | `'city'`, `'district'` | `locations.level` |
| `provider_verification_status` | `'unverified'`, `'pending'`, `'verified'`, `'rejected'` | `provider_profiles.verification_status` |
| `provider_delivery_preference` | `'in_person'`, `'remote'`, `'both'` | `provider_profiles.delivery_preference`, `services.delivery_type` |
| `qualification_type` | `'academic_degree'`, `'professional_license'`, `'certificate'`, `'training'` | `qualifications.credential_type` |
| `qualification_verification_status` | `'pending'`, `'verified'`, `'rejected'` | `qualifications.verification_status` |
| `service_pricing_model` | `'fixed'`, `'hourly'`, `'starting_at'`, `'custom_quote'` | `services.pricing_model` |
| `service_delivery_mode` | `'onsite'`, `'remote'`, `'office'`, `'hybrid'` | `services.delivery_mode` |
| `service_publication_status` | `'draft'`, `'published'`, `'inactive'` | `services.status` |

---

## 5. Implemented Tables (18 Base Tables — All RLS-Enabled)

### 5.1 Identity, Locations & Catalog

1. **`public.locations`** (`000002`):
   - Columns: `id`, `parent_id` (self-FK for `city` → `district`), `level`, `slug` (UNIQUE), `name_ar`, `name_en`, `country_code` (default `'YE'`), `latitude`, `longitude`, `sort_order`, `is_active`, `created_at`, `updated_at`.
2. **`public.profiles`** (`000003`, `000006`, `000030`):
   - Columns: `id` (PK, FK `auth.users`), `full_name`, `email`, `avatar_url`, `bio`, `city`, `area`, `phone`, `contact_email`, `is_phone_visible`, `is_email_visible`, `location_id`, `role`, `preferred_locale` (`'ar'` | `'en'`), `is_active`, `account_status` (`'active'` | `'suspended'`), `suspended_at`, `suspended_by` (FK `profiles`), `suspension_reason`, `created_at`, `updated_at`.
   - Protected by `trg_protect_profile_privileged_columns` (blocks self-modification of `role`, `is_active`, `account_status`, `suspended_*`).
3. **`public.categories`** (`000002`, `000008`):
   - Columns: `id`, `slug` (UNIQUE), `name_ar` (UNIQUE), `name_en` (UNIQUE), `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active`, `created_at`, `updated_at`. Seeded with 5 official main categories.
4. **`public.subcategories`** (`000002`, `000008`):
   - Columns: `id`, `category_id` (FK `categories`), `slug` (UNIQUE), `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active`, `created_at`, `updated_at`. Seeded with 21 specializations; defines `UNIQUE (id, category_id)`.

### 5.2 Provider Profiles, Credentials, Portfolio & Services

5. **`public.provider_profiles`** (`000003`, `000007`, `000010`):
   - Columns: `id`, `user_id` (UNIQUE FK `profiles`), `slug` (UNIQUE), `display_name`, `headline_ar`, `headline_en`, `bio_ar`, `bio_en`, `primary_category_id` (FK `categories`), `primary_specialization`, `skills` (`text[]`, GIN-indexed), `experience_summary`, `location_id` (FK `locations`), `city`, `area`, `delivery_preference`, `years_of_experience`, `verification_status`, `verified_at`, `is_available`, `is_published`, `created_at`, `updated_at`.
   - Protected by `trg_protect_provider_privileged_columns` (blocks self-verification).
   - Indexed with `pg_trgm` GIN indexes on `display_name`, `primary_specialization`, `headline_ar`, `headline_en`, and GIN on `skills`.
6. **`public.qualifications`** (`000007`, `000032`, `000035`):
   - Columns: `id`, `provider_id` (FK `provider_profiles`), `title`, `institution_name`, `credential_type`, `issue_year`, `document_storage_path` (private `provider-documents` path), `document_file_name`, `verification_status`, `verified_at`, `verified_by` (FK `profiles`, indexed in `035`), `created_at`, `updated_at`.
   - Direct table `SELECT` is restricted strictly to the owning provider and moderators/admins (`032`); public visitors read `public.public_qualifications` which omits `document_storage_path` and `document_file_name`.
7. **`public.portfolio_items`** (`000016`):
   - Columns: `id`, `provider_id` (FK `provider_profiles`), `title`, `description`, `image_url` (`portfolio` bucket), `is_published`, `created_at`, `updated_at`.
8. **`public.services`** (`000004`, `000009`, `000010`, `000035`):
   - Columns: `id`, `provider_id` (FK `provider_profiles`), `category_id` (FK `categories`), `subcategory_id` (composite FK `(subcategory_id, category_id)` → `subcategories`, indexed in `035`), `location_id` (FK `locations`), `slug` (UNIQUE), `title_ar`, `title_en`, `description_ar`, `description_en`, `pricing_model`, `price_amount`, `currency_code` (default `'YER'`), `pricing_unit`, `delivery_mode`, `delivery_type`, `city`, `area`, `cover_image_url` (`service-images` bucket), `status` (`'draft'` | `'published'` | `'inactive'`), `is_active` (synced with `status = 'published'`), `created_at`, `updated_at`.
   - Indexed with `pg_trgm` GIN indexes on `title_ar` and `title_en`.

### 5.3 Service Requests, Reviews & Notifications

9. **`public.service_requests`** (`000018`, `000026`, `000027`):
   - Columns: `id`, `customer_id` (FK `profiles`), `provider_id` (FK `provider_profiles`), `service_id` (FK `services`), `description`, `location`, `delivery_type`, `status` (`pending` | `accepted` | `declined` | `in_progress` | `completed` | `cancelled`), `agreed_amount`, `agreed_currency`, `payment_timing`, `payment_terms_note`, `created_at`, `updated_at`.
   - Enforces anti-self-booking and server-side state transition guards.
10. **`public.request_status_history`** (`000019`, `000027`):
    - Columns: `id`, `request_id` (FK `service_requests`), `previous_status`, `new_status`, `changed_by` (FK `profiles`), `created_at`.
11. **`public.reviews`** (`000017`, `000027`):
    - Columns: `id`, `customer_id` (FK `profiles`), `provider_id` (FK `provider_profiles`), `service_request_id` (UNIQUE FK `service_requests`), `rating` (`1..5`), `comment`, `is_visible`, `created_at`, `updated_at`.
    - Trigger-verified: only the owning customer of a **completed** `service_request` can submit at most one review per request (payment confirmation alone never unlocks reviews).
12. **`public.notifications`** (`000020`):
    - Columns: `id`, `recipient_id` (FK `profiles`), `type`, `title`, `message`, `related_entity_id`, `is_read`, `created_at`.

### 5.4 Local Transfer Payments & Receipts (`000026`)

13. **`public.provider_payment_methods`**:
    - Columns: `id`, `provider_id` (FK `provider_profiles`), `method_type` (local bank, wallet, remittance network), `provider_name`, `account_label`, `beneficiary_name`, `account_identifier`, `currency_code`, `instructions`, `is_active`, `sort_order`, `created_at`, `updated_at`.
14. **`public.payment_receipts`**:
    - Columns: `id`, `request_id` (FK `service_requests`), `customer_id` (FK `profiles`), `provider_id` (FK `provider_profiles`), `payment_method_id` (FK `provider_payment_methods`), `uploaded_by` (FK `profiles`), `transfer_channel_name`, `sender_name`, `transferred_amount`, `currency_code`, `transfer_date`, `transfer_reference`, `customer_note`, `receipt_storage_path` (private `payment-receipts` bucket), `receipt_file_name`, `receipt_mime_type`, `receipt_file_size`, `status`, `reviewed_by` (FK `profiles`), `reviewed_at`, `provider_review_note`, `rejection_reason`, `created_at`, `updated_at`.
15. **`public.payment_receipt_audit_logs`**:
    - Columns: `id`, `receipt_id` (FK `payment_receipts`), `request_id` (FK `service_requests`), `actor_id` (FK `profiles`), `actor_role`, `action`, `previous_status`, `new_status`, `amount_snapshot`, `currency_snapshot`, `reason`, `created_at`.

### 5.5 Authentication OTP & Admin Governance

16. **`public.email_otp_challenges`** (`000028`, `000029`):
    - Columns: `id`, `email`, `purpose` (`'signup'` | `'recovery'`), `code_hash`, `salt`, `attempts`, `max_attempts`, `expires_at`, `consumed_at`, `created_at`.
    - RLS enabled with **zero** policies for `anon`/`authenticated` (accessible only by `service_role`).
17. **`public.admin_roles`** (`000024`):
    - Columns: `id`, `user_id` (FK `profiles`), `role`, `permissions` (`text[]`), `is_active`, `notes`, `assigned_by` (FK `profiles`), `created_at`, `updated_at`.
18. **`public.admin_audit_logs`** (`000030`):
    - Columns: `id`, `admin_id` (FK `profiles`), `target_user_id` (FK `profiles`), `action_type` (`'suspend_user'` | `'reactivate_user'`), `previous_status`, `new_status`, `reason`, `created_at`.

---

## 6. Sanitized Public Views (2 Security-Invoker Views)

Both views run with `security_invoker = true` (Migration `032`), delegating row filtering to private `app_private` helper functions so no Supabase Security Advisor `security_definer_view` warning occurs:

1. **`public.public_profiles`**: Exposes `(id, full_name, avatar_url, bio, city, area, location_id, created_at)` for active users (`is_active = true`), omitting `email`, `phone`, `contact_email`, `role`, `preferred_locale`, and suspension fields.
2. **`public.public_qualifications`**: Exposes `(id, provider_id, title, institution_name, credential_type, issue_year, has_supporting_document, verification_status, verified_at, created_at)` for published providers while omitting `document_storage_path`, `document_file_name`, and `verified_by`.

---

## 7. Database RPCs & Security Functions

| Function | Migration | Purpose |
|---|---|---|
| `search_marketplace(...)` | `033` | Indexed PostgreSQL search across services & providers using `pg_trgm`/GIN indexes, real `reviews` rating aggregation, sorting (`relevance`, `newest`, `highest_rated`, `price_asc`, `price_desc`, `most_experienced`), and pagination (`SECURITY INVOKER`). |
| `get_public_provider_contact(p_provider_user_id)` | `031` | Returns provider phone/contact_email **only** if the provider profile is published, active, and visibility flags (`is_phone_visible` / `is_email_visible`) are enabled. |
| `get_request_counterpart_profile(p_request_id)` | `031` | Returns the counterpart's sanitized identity & opted-in contact info strictly to participants of that `service_request`. |
| `verify_or_increment_otp_attempt(p_challenge_id, p_code_hash)` | `032` | Atomic `FOR UPDATE` 4-digit OTP check & attempt increment (`service_role` only). |
| `get_auth_user_for_otp(p_email)` | `028` | Fast email lookup against `auth.users` for OTP issuance (`service_role` only). |
| `admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status` | `030` | Server-verified admin directory, user inspection, and audited suspend/reactivate operations. |
| `get_admin_platform_stats()` | `024` | Live aggregate platform metrics for `/admin/dashboard`. |
| `revoke_user_auth_sessions(p_target_user_id)` | `034` | Purges active rows from `auth.sessions` and `auth.refresh_tokens` on admin suspension (`service_role` only). |
| `is_account_active`, `is_admin`, `is_active_admin`, `is_moderator_or_admin`, `current_user_role` | `005`, `024`, `030` | Reusable authorization predicates across RLS policies and triggers. |

---

## 8. Row Level Security, Storage Policies & Performance

- **RLS Enabled on All 18 Tables**: Every policy uses `(select auth.uid())` initplan caching (Migration `035`) to prevent per-row `auth.uid()` re-evaluation.
- **5 Storage Buckets**: `avatars` (public, 2 MB), `service-images` (public, 5 MB), `portfolio` (public, 5 MB), `provider-documents` (private, 5 MB), `payment-receipts` (private, 10 MB). All write policies require `public.is_account_active((select auth.uid()))` (Migration `034`).
- **Deferred Future Concepts (Not Migrated)**: Normalized `skills`/`provider_skills` join tables (providers currently store GIN-indexed `skills text[]`), `favorites`, and `reports` are not part of the current schema and may be introduced in future migrations if prioritized.


---

## WP01 — Provider Identity Verification Schema (Migration `20261204000053`)

Strictly additive tables and private storage isolated from professional `qualifications` and public provider profiles:

- **Private Storage Bucket:** `provider-identity-documents` (`public = false`, `5 MB` max, `image/jpeg`, `image/png`, `image/webp` only; RLS allows SELECT only for active owner or active reviewer holding explicit `identity:review`).
- **`public.provider_identity_submissions`:** Versioned provider identity verification records (`national_id` / `passport`), explicit lifecycle statuses (`not_submitted` → `submitted` → `screening_pending` → `screening_completed` → `under_review` → `resubmission_required` / `approved` / `rejected`), workflow queues (`ready_quick_review`, `detailed_review`, `resubmission_suggested`, `technical_failure`), reviewer assignment, advisory screening report JSONB, retention timestamp (`retention_delete_after`), and `legal_hold` flag.
- **`public.provider_identity_documents`:** Private UUID storage references per side (`front`, `back`, `passport_photo_page`), dimensions, SHA-256 digest, and metadata-stripped flag.
- **`public.provider_identity_screening_jobs`:** Idempotent persistent screening job queue with `FOR UPDATE SKIP LOCKED` claiming, retry limits, stale-lock recovery, and cost tracking.
- **`public.provider_identity_audit_logs`:** Immutable append-only audit trail (UPDATE/DELETE blocked by trigger) recording submissions, screening outcomes, reviewer assignments, document previews, human decisions, and retention purges.
- **Additive Columns on `public.provider_profiles`:** `identity_verification_status`, `identity_verified_at`, and `identity_submission_id` protected against direct tampering by `protect_provider_privileged_columns()` and omitted from all public profile queries.
- **RBAC Update:** Explicit `identity:review` permission enforced by `public.has_identity_review_permission()` and `public.has_admin_permission('identity:review')`.

---

## 10. WP02 Provider Readiness & Service Publication Enforcement (`20261204000054`)

- **Additive `public.provider_profiles` Columns (protected by `protect_provider_privileged_columns()` and `provider_profiles_insert_owner`):**
  - `provider_terms_accepted_at`, `provider_terms_version` (mutated strictly via `public.accept_provider_terms(p_terms_version)`).
  - `service_creation_restricted`, `service_publication_restricted`, `service_restriction_reason`, `service_restricted_at`, `service_restricted_by` (mutated strictly via `public.admin_set_provider_service_restriction(...)` requiring `providers:manage` + mandatory reason ≥ 10 chars + immutable `admin_activity_logs`).
- **Policy Configuration (`public.platform_settings`):** `provider_readiness_policy` (`current_terms_version = "2026-12-v1"`, `require_payment_method = true`, `legacy_auto_unpublish = false`).
- **Database Enforcement (`public.services`):**
  - `trg_services_enforce_provider_eligibility` (`BEFORE INSERT OR UPDATE`) enforces centralized readiness (`public.evaluate_provider_readiness_internal`) on all new service creation (`INSERT`) and draft publication/reactivation (`draft|inactive -> published`) while preserving existing legacy services, draft editing, safe pausing, and active orders.
  - `app_private.has_customer_request_for_service(service_id, customer_id)` preserves customer visibility on services linked to their existing requests even if the provider later becomes restricted.
- **Admin Integration RPCs:** Updated `admin_get_provider_detail` (returns `readiness`), `admin_reactivate_service`, `admin_list_services`, and `admin_get_service_detail` (zero silent bypass of identity/security checks, preserving WP04 order states).
