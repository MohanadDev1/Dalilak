# Database Schema & Security Architecture — Dalilak

## 1. Overview & Architectural Scope

Dalilak uses **PostgreSQL 15+** on **Supabase** with strict **Row Level Security (RLS)**, **UUID primary keys**, declarative **foreign key and check constraints**, and **bilingual (Arabic/English)** catalog support.

In accordance with **Task T-005**:
- **Implemented in SQL Migrations (`supabase/migrations/`)**: The **6 Core Foundation Entities** (`locations`, `profiles`, `provider_profiles`, `categories`, `subcategories`, `services`), shared domain `ENUM` types, audit timestamp triggers, privilege-escalation guards, and Row Level Security policies.
- **Defined in Proposed Schema Specification (Section 5)**: The **9 Planned Domain Entities** (`skills`, `provider_skills`, `qualifications`, `portfolio_items`, `service_requests`, `reviews`, `favorites`, `reports`, `notifications`) to be migrated when their corresponding feature vertical slices are built.

See [`docs/ERD.md`](./ERD.md) for the visual Mermaid Entity-Relationship Diagrams and relationship cardinality matrix.

---

## 2. Database Naming Conventions

All database objects in the `public` schema strictly follow these conventions:

| Database Object | Convention | Examples |
|---|---|---|
| **Tables** | `snake_case`, plural nouns | `profiles`, `provider_profiles`, `service_requests` |
| **Views** | `snake_case`, descriptive plural nouns | `public_profiles` |
| **Columns** | `snake_case`, singular | `full_name`, `years_of_experience`, `price_amount` |
| **Bilingual Text Columns** | `<attribute>_ar` (Arabic) and `<attribute>_en` (English) | `name_ar`, `name_en`, `title_ar`, `title_en` |
| **Boolean Columns** | Prefixed with `is_`, `has_`, or `can_` | `is_active`, `is_published`, `is_available`, `is_read` |
| **Timestamps** | `<event>_at` (`timestamptz` stored in UTC) | `created_at`, `updated_at`, `verified_at`, `completed_at` |
| **Primary Keys** | `id uuid PRIMARY KEY DEFAULT gen_random_uuid()` (except `profiles.id`, which references `auth.users(id)`) | `id` |
| **Foreign Keys (Columns)** | `<singular_target>_id` | `user_id`, `provider_id`, `category_id`, `subcategory_id`, `location_id` |
| **Foreign Key Constraints** | `fk_<table>_<target_or_column>` | `fk_services_provider`, `fk_services_subcategory_category` |
| **Unique Constraints / Indexes** | `uq_<table>_<columns>` | `uq_provider_profiles_user_id`, `uq_subcategories_id_category` |
| **Check Constraints** | `chk_<table>_<rule>` | `chk_locations_hierarchy_level`, `chk_services_pricing_consistency` |
| **Secondary Indexes** | `idx_<table>_<columns_or_purpose>` | `idx_services_category_subcategory`, `idx_services_discovery` |
| **Triggers** | `trg_<table>_<action>` | `trg_profiles_updated_at`, `trg_protect_profile_privileged_columns` |
| **Enums** | `snake_case`, singular domain noun | `platform_role`, `location_level`, `service_pricing_model` |
| **RLS Policies** | `<table>_<operation>_<audience_rule>` | `profiles_select_own_or_staff`, `services_insert_provider_owner` |

---

## 3. Core Data Rules & Normalization Principles

1. **Shared User Identity & Single-Account Dual Mode**:
   - Every authenticated user has exactly one row in `public.profiles` (`id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE`), automatically provisioned by the `on_auth_user_created` trigger.
   - Any user can operate as a **Service Seeker (Customer)** immediately using their `public.profiles` identity.
   - To operate as a **Service Provider**, the user creates a single linked row in `public.provider_profiles` (`user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE`). No second account or separate login is ever created.
2. **Separation of General User Info vs. Professional Provider Info**:
   - General account fields (`full_name`, `avatar_url`, `phone`, `preferred_locale`, `role`, personal `location_id`) live exclusively in `public.profiles`.
   - Professional marketplace fields (`display_name`, `slug`, `headline_ar`, `headline_en`, `bio_ar`, `bio_en`, `primary_category_id`, `years_of_experience`, `verification_status`, `is_available`, `is_published`) live exclusively in `public.provider_profiles`.
3. **One-to-Many Provider Services**:
   - A single `provider_profiles` record may own multiple `services` rows (`services.provider_id REFERENCES provider_profiles(id)`).
4. **Category & Subcategory Relational Consistency (Composite Foreign Key)**:
   - Every service belongs to a required `category_id` and an optional `subcategory_id`.
   - `public.subcategories` defines `CONSTRAINT uq_subcategories_id_category UNIQUE (id, category_id)`.
   - `public.services` defines `CONSTRAINT fk_services_subcategory_category FOREIGN KEY (subcategory_id, category_id) REFERENCES public.subcategories(id, category_id) ON DELETE RESTRICT`.
   - PostgreSQL's `MATCH SIMPLE` composite FK semantics guarantee that if `subcategory_id IS NULL`, the service is valid at the category level; if `subcategory_id IS NOT NULL`, it **must** belong to the exact same `category_id` on that service row.
5. **Hierarchical Geographic Locations (Cities & Districts)**:
   - `public.locations` models both **cities/governorates** (`level = 'city'`, `parent_id IS NULL`) and smaller **administrative areas/districts** (`level = 'district'`, `parent_id REFERENCES public.locations(id)`), enforced by `chk_locations_hierarchy_level`.
6. **Zero Redundant Storage**:
   - Derived metrics (such as average provider rating or review count) are never stored as mutable columns in foundation tables; they will be computed deterministically via indexed aggregations or views when the `reviews` entity is introduced.

---

## 4. Part I — Implemented Foundation Entities (Migrations `000001` – `000005`)

### 4.1 Domain Enumerations (`20261110000001_foundation_extensions_and_types.sql`)

| Enum Name | Allowed Values | Purpose |
|---|---|---|
| `public.platform_role` | `'user'`, `'moderator'`, `'admin'` | Platform access control role on `profiles`. |
| `public.location_level` | `'city'`, `'district'` | Distinguishes top-level cities/governorates from smaller administrative districts. |
| `public.provider_verification_status` | `'unverified'`, `'pending'`, `'verified'`, `'rejected'` | Credential & identity verification lifecycle for `provider_profiles`. |
| `public.provider_delivery_preference` | `'in_person'`, `'remote'`, `'both'` | Provider-level service delivery preference (`20261110000007`). |
| `public.qualification_type` | `'academic_degree'`, `'professional_license'`, `'certificate'`, `'training'` | Credential classification for `qualifications` (`20261110000007`). |
| `public.qualification_verification_status` | `'pending'`, `'verified'`, `'rejected'` | Verification status for `qualifications` (`20261110000007`). |
| `public.service_pricing_model` | `'fixed'`, `'hourly'`, `'starting_at'`, `'custom_quote'` | Pricing structure for a `services` listing. |
| `public.service_delivery_mode` | `'onsite'`, `'remote'`, `'office'`, `'hybrid'` | How and where a service is delivered. |
| `public.service_publication_status` | `'draft'`, `'published'`, `'inactive'` | Publication workflow status for `services` (`20261110000009`). |

---

### 4.2 Entity 1: `public.locations` (`20261110000002_foundation_locations_and_catalog.sql`)

Normalized hierarchical table representing cities/governorates and smaller administrative districts.

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | `gen_random_uuid()` | `PRIMARY KEY` |
| `parent_id` | `uuid` | `NULL` | `NULL` | `FK -> public.locations(id) ON DELETE RESTRICT` |
| `level` | `public.location_level` | `NOT NULL` | — | `'city'` requires `parent_id IS NULL`; `'district'` requires `parent_id IS NOT NULL` |
| `slug` | `text` | `NOT NULL` | — | `UNIQUE`, lowercase kebab-case (`^[a-z0-9]+(-[a-z0-9]+)*$`) |
| `name_ar` | `text` | `NOT NULL` | — | Arabic display name (unique per city / per parent city) |
| `name_en` | `text` | `NOT NULL` | — | English display name (unique per city / per parent city) |
| `country_code` | `char(2)` | `NOT NULL` | `'YE'` | ISO 3166-1 alpha-2 (`^[A-Z]{2}$`) |
| `latitude` | `numeric(9,6)` | `NULL` | `NULL` | `-90` to `90` (paired with `longitude`) |
| `longitude` | `numeric(9,6)` | `NULL` | `NULL` | `-180` to `180` (paired with `latitude`) |
| `sort_order` | `integer` | `NOT NULL` | `0` | Display ordering |
| `is_active` | `boolean` | `NOT NULL` | `true` | Controls public visibility |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_locations_updated_at` |

**Indexes**:
- `uq_locations_city_name_ar` (`name_ar WHERE parent_id IS NULL`)
- `uq_locations_city_name_en` (`name_en WHERE parent_id IS NULL`)
- `uq_locations_district_parent_name_ar` (`parent_id, name_ar WHERE parent_id IS NOT NULL`)
- `uq_locations_district_parent_name_en` (`parent_id, name_en WHERE parent_id IS NOT NULL`)
- `idx_locations_parent_id` (`parent_id`)
- `idx_locations_level_active_sort` (`level, is_active, sort_order`)

---

### 4.3 Entity 2: `public.profiles` (`20261110000003` & `20261110000006`)

Shared user identity linked 1:1 with `auth.users`. Stores general user information only.

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | — | `PRIMARY KEY`, `FK -> auth.users(id) ON DELETE CASCADE` |
| `full_name` | `text` | `NOT NULL` | — | `CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120)` |
| `avatar_url` | `text` | `NULL` | `NULL` | Optional profile image URL (`avatars` Supabase Storage bucket) |
| `bio` | `text` | `NULL` | `NULL` | Short general biography; `CHECK (bio IS NULL OR char_length(btrim(bio)) <= 500)` |
| `city` | `text` | `NULL` | `NULL` | City / Governorate name (`2..80` chars) |
| `area` | `text` | `NULL` | `NULL` | Administrative area / district (`2..100` chars) |
| `phone` | `text` | `NULL` | `NULL` | Protected by RLS; `CHECK (phone IS NULL OR phone ~ '^\+?[0-9]{7,15}$')` |
| `contact_email` | `text` | `NULL` | `NULL` | Optional contact email protected by RLS |
| `is_phone_visible` | `boolean` | `NOT NULL` | `false` | Controls whether phone may be shared with providers on active service requests |
| `is_email_visible` | `boolean` | `NOT NULL` | `false` | Controls whether contact email may be shared with providers on active service requests |
| `location_id` | `uuid` | `NULL` | `NULL` | `FK -> public.locations(id) ON DELETE SET NULL` |
| `role` | `public.platform_role` | `NOT NULL` | `'user'` | Protected against self-escalation by `trg_protect_profile_privileged_columns` |
| `preferred_locale` | `text` | `NOT NULL` | `'ar'` | `CHECK (preferred_locale IN ('ar', 'en'))` |
| `is_active` | `boolean` | `NOT NULL` | `true` | Protected against self-modification by non-admins |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_profiles_updated_at` |

**Companion Sanitized View (`public.public_profiles`)**:
- Projects only `(id, full_name, avatar_url, location_id, created_at, bio, city, area)` where `is_active = true`.
- Never exposes `phone`, `contact_email`, `is_phone_visible`, `is_email_visible`, `role`, or `preferred_locale`.

**Supabase Storage Bucket (`avatars` in `20261110000006`)**:
- Public read for rendered avatars; authenticated `INSERT`, `UPDATE`, and `DELETE` restricted by RLS on `storage.objects` to the user's own folder (`(storage.foldername(name))[1] = auth.uid()::text`).
- Restricted to `image/jpeg`, `image/png`, and `image/webp` up to `2 MB` (`2,097,152` bytes).

---

### 4.4 Entity 3: `public.provider_profiles` (`20261110000003` & `20261110000007`)

Optional 1:1 professional identity linked to `public.profiles(id)` via `user_id`.

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | `gen_random_uuid()` | `PRIMARY KEY` |
| `user_id` | `uuid` | `NOT NULL` | — | `UNIQUE`, `FK -> public.profiles(id) ON DELETE CASCADE` |
| `slug` | `text` | `NOT NULL` | — | `UNIQUE`, URL-safe identifier (`^[a-z0-9]+(-[a-z0-9]+)*$`) |
| `display_name` | `text` | `NOT NULL` | — | Public professional name (`2..120` chars) |
| `headline_ar` | `text` | `NULL` | `NULL` | Arabic specialization headline |
| `headline_en` | `text` | `NULL` | `NULL` | English specialization headline |
| `bio_ar` | `text` | `NULL` | `NULL` | Arabic professional biography |
| `bio_en` | `text` | `NULL` | `NULL` | English professional biography |
| `primary_category_id` | `uuid` | `NULL` | `NULL` | `FK -> public.categories(id) ON DELETE SET NULL` |
| `primary_specialization` | `text` | `NULL` | `NULL` | Primary specialization title (`2..120` chars) |
| `skills` | `text[]` | `NOT NULL` | `'{}'` | Array of skill tags (`cardinality(skills) <= 25`, GIN-indexed) |
| `location_id` | `uuid` | `NULL` | `NULL` | `FK -> public.locations(id) ON DELETE SET NULL` |
| `city` | `text` | `NULL` | `NULL` | City / Governorate name (`2..80` chars) |
| `area` | `text` | `NULL` | `NULL` | Administrative area / district (`2..100` chars) |
| `delivery_preference` | `public.provider_delivery_preference` | `NOT NULL` | `'both'` | `'in_person'`, `'remote'`, or `'both'` |
| `years_of_experience` | `smallint` | `NOT NULL` | `0` | `CHECK (years_of_experience BETWEEN 0 AND 70)` |
| `experience_summary` | `text` | `NULL` | `NULL` | Detailed career summary (`<= 2000` chars) |
| `verification_status` | `public.provider_verification_status` | `NOT NULL` | `'unverified'` | Protected by `trg_protect_provider_privileged_columns` |
| `verified_at` | `timestamptz` | `NULL` | `NULL` | Non-null if and only if `verification_status = 'verified'` |
| `is_available` | `boolean` | `NOT NULL` | `true` | Whether provider currently accepts new service requests |
| `is_published` | `boolean` | `NOT NULL` | `false` | Whether provider profile is publicly listed |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_provider_profiles_updated_at` |

**Indexes**:
- `uq_provider_profiles_user_id` (`user_id`)
- `uq_provider_profiles_slug` (`slug`)
- `idx_provider_profiles_primary_category_id` (`primary_category_id`)
- `idx_provider_profiles_location_id` (`location_id`)
- `idx_provider_profiles_marketplace_filter` (`is_published, is_available, verification_status`)
- `idx_provider_profiles_published_created_at` (`created_at DESC WHERE is_published = true` in `20261110000010`)
- `idx_provider_profiles_skills_gin` (`GIN (skills)` in `20261110000010`)
- `idx_provider_profiles_display_name_trgm` (`GIN (display_name gin_trgm_ops)`)
- `idx_provider_profiles_specialization_trgm` (`GIN (primary_specialization gin_trgm_ops)` in `20261110000010`)
- `idx_provider_profiles_headline_ar_trgm` (`GIN (headline_ar gin_trgm_ops)` in `20261110000010`)
- `idx_provider_profiles_headline_en_trgm` (`GIN (headline_en gin_trgm_ops)` in `20261110000010`)

---

### 4.5 Entity 4: `public.categories` (`20261110000002` & `20261110000008`)

Top-level service categories seeded with the 5 official Main Categories (`educational-services`, `technical-services`, `academic-services`, `creative-services`, `professional-services`).

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | `gen_random_uuid()` | `PRIMARY KEY` |
| `slug` | `text` | `NOT NULL` | — | `UNIQUE`, kebab-case |
| `name_ar` | `text` | `NOT NULL` | — | `UNIQUE`, Arabic category name |
| `name_en` | `text` | `NOT NULL` | — | `UNIQUE`, English category name |
| `description_ar` | `text` | `NULL` | `NULL` | Optional Arabic description |
| `description_en` | `text` | `NULL` | `NULL` | Optional English description |
| `icon_name` | `text` | `NULL` | `NULL` | UI icon identifier |
| `sort_order` | `integer` | `NOT NULL` | `0` | Display ordering |
| `is_active` | `boolean` | `NOT NULL` | `true` | Public visibility flag |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_categories_updated_at` |

---

### 4.6 Entity 5: `public.subcategories` (`20261110000002` & `20261110000008`)

Second-level specializations within a parent `category`, seeded with 21 official subcategories across the 5 main categories.

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | `gen_random_uuid()` | `PRIMARY KEY` |
| `category_id` | `uuid` | `NOT NULL` | — | `FK -> public.categories(id) ON DELETE RESTRICT` |
| `slug` | `text` | `NOT NULL` | — | `UNIQUE`, kebab-case |
| `name_ar` | `text` | `NOT NULL` | — | Unique per `category_id` (`uq_subcategories_category_name_ar`) |
| `name_en` | `text` | `NOT NULL` | — | Unique per `category_id` (`uq_subcategories_category_name_en`) |
| `description_ar` | `text` | `NULL` | `NULL` | Optional Arabic description |
| `description_en` | `text` | `NULL` | `NULL` | Optional English description |
| `icon_name` | `text` | `NULL` | `NULL` | Optional UI icon identifier (`20261110000008`) |
| `sort_order` | `integer` | `NOT NULL` | `0` | Display ordering |
| `is_active` | `boolean` | `NOT NULL` | `true` | Public visibility flag (also requires parent `categories.is_active = true` under RLS) |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_subcategories_updated_at` |

**Key Integrity Constraint**:
- `CONSTRAINT uq_subcategories_id_category UNIQUE (id, category_id)` allows `public.services` to reference `(subcategory_id, category_id)` as a composite foreign key.

---

### 4.7 Entity 6: `public.services` (`20261110000004` & `20261110000009`)

Services offered by a provider (`1:N` from `provider_profiles`).

| Column | Type | Nullable | Default | Constraints / Notes |
|---|---|---|---|---|
| `id` | `uuid` | `NOT NULL` | `gen_random_uuid()` | `PRIMARY KEY` |
| `provider_id` | `uuid` | `NOT NULL` | — | `FK -> public.provider_profiles(id) ON DELETE CASCADE` |
| `category_id` | `uuid` | `NOT NULL` | — | `FK -> public.categories(id) ON DELETE RESTRICT` |
| `subcategory_id` | `uuid` | `NULL` | `NULL` | Composite `FK (subcategory_id, category_id) -> public.subcategories(id, category_id) ON DELETE RESTRICT` |
| `location_id` | `uuid` | `NULL` | `NULL` | `FK -> public.locations(id) ON DELETE SET NULL` |
| `slug` | `text` | `NOT NULL` | — | `UNIQUE`, kebab-case |
| `title_ar` | `text` | `NOT NULL` | — | `3..160` characters |
| `title_en` | `text` | `NULL` | `NULL` | Optional English title (`3..160` chars) |
| `description_ar` | `text` | `NOT NULL` | — | Minimum `10` characters |
| `description_en` | `text` | `NULL` | `NULL` | Optional English description |
| `pricing_model` | `public.service_pricing_model` | `NOT NULL` | `'fixed'` | `'fixed'`, `'hourly'`, `'starting_at'`, `'custom_quote'` |
| `price_amount` | `numeric(12,2)` | `NULL` | `NULL` | Required and `>= 0` when `pricing_model IN ('fixed', 'hourly', 'starting_at')` |
| `currency_code` | `char(3)` | `NOT NULL` | `'YER'` | ISO 4217 currency code (`^[A-Z]{3}$`) |
| `pricing_unit` | `text` | `NULL` | `NULL` | Optional pricing unit (`1..60` chars, e.g., per session, per hour) |
| `delivery_mode` | `public.service_delivery_mode` | `NOT NULL` | `'onsite'` | `'onsite'`, `'remote'`, `'office'`, `'hybrid'` |
| `delivery_type` | `public.provider_delivery_preference` | `NOT NULL` | `'both'` | `'in_person'`, `'remote'`, or `'both'` |
| `city` | `text` | `NULL` | `NULL` | City / Governorate where applicable (`2..80` chars) |
| `area` | `text` | `NULL` | `NULL` | Service area / district where applicable (`2..100` chars) |
| `cover_image_url` | `text` | `NULL` | `NULL` | Cover image URL in `service-images` Supabase Storage bucket |
| `status` | `public.service_publication_status` | `NOT NULL` | `'draft'` | `'draft'`, `'published'`, or `'inactive'` |
| `is_active` | `boolean` | `NOT NULL` | `true` | Automatically synchronized with `status = 'published'` via `trg_services_sync_publication_status` |
| `created_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Creation timestamp |
| `updated_at` | `timestamptz` | `NOT NULL` | `timezone('utc', now())` | Auto-updated via `trg_services_updated_at` |

**Supabase Storage Bucket (`service-images` in `20261110000009`)**:
- Configured with `5 MB` file size limit and allowed MIME types `image/jpeg`, `image/png`, `image/webp`.
- Publicly readable for rendered service cover images; `INSERT`, `UPDATE`, and `DELETE` restricted by RLS on `storage.objects` to the owning user's folder (`(storage.foldername(name))[1] = auth.uid()::text`).

**Indexes**:
- `idx_services_provider_id` (`provider_id`)
- `idx_services_category_subcategory` (`category_id, subcategory_id`)
- `idx_services_location_id` (`location_id`)
- `idx_services_discovery` (`is_active, category_id, delivery_mode, pricing_model`)
- `idx_services_status_category_created` (`status, category_id, created_at DESC` in `20261110000009`)
- `idx_services_published_created_at` (`created_at DESC WHERE status = 'published' AND is_active = true` in `20261110000010`)
- `idx_services_created_at` (`created_at DESC`)
- `idx_services_title_ar_trgm` (`GIN (title_ar gin_trgm_ops)`)
- `idx_services_title_en_trgm` (`GIN (title_en gin_trgm_ops)` in `20261110000010`)

---

## 5. Part II — Planned Domain Entities Specification (Entities 7–15)

The following 9 entities are architecturally designed to integrate seamlessly with the 6 foundation tables in subsequent feature tasks without modifying existing primary or foreign keys.

### 5.1 Entity 7: `public.skills` (Planned)
Normalized catalog of professional, academic, and technical skills.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**: `category_id uuid NULL REFERENCES public.categories(id) ON DELETE SET NULL`
- **Columns**:
  - `slug text NOT NULL UNIQUE`
  - `name_ar text NOT NULL UNIQUE`
  - `name_en text NOT NULL UNIQUE`
  - `is_active boolean NOT NULL DEFAULT true`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Indexes**: `idx_skills_category_id (category_id)`, `idx_skills_active (is_active)`

### 5.2 Entity 8: `public.provider_skills` (Planned)
Many-to-many association linking `provider_profiles` to `skills`.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE`
  - `skill_id uuid NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE`
- **Columns**:
  - `proficiency_level public.skill_proficiency_level NOT NULL DEFAULT 'advanced'` (`'intermediate'`, `'advanced'`, `'expert'`)
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Constraints**: `CONSTRAINT uq_provider_skills_pair UNIQUE (provider_id, skill_id)`
- **Indexes**: `idx_provider_skills_skill_id (skill_id)`

### 5.3 Entity 9: `public.qualifications` (Implemented in `20261110000007_provider_profile_management.sql`)
Academic degrees, professional licenses, and certificates belonging to a provider.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE`
  - `verified_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL`
- **Columns**:
  - `title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 160)`
  - `institution_name text NOT NULL CHECK (char_length(btrim(institution_name)) BETWEEN 2 AND 160)`
  - `credential_type public.qualification_type NOT NULL DEFAULT 'certificate'` (`'academic_degree'`, `'professional_license'`, `'certificate'`, `'training'`)
  - `issue_year smallint NULL CHECK (issue_year BETWEEN 1950 AND 2100)`
  - `document_storage_path text NULL` (Private `provider-documents` Supabase Storage bucket path; never publicly readable)
  - `document_file_name text NULL`
  - `verification_status public.qualification_verification_status NOT NULL DEFAULT 'pending'` (`'pending'`, `'verified'`, `'rejected'`), protected against self-verification by `trg_protect_qualification_privileged_columns`
  - `verified_at timestamptz NULL`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Sanitized Companion View (`public.public_qualifications`)**:
  - Exposes `(id, provider_id, title, institution_name, credential_type, issue_year, verification_status, verified_at, created_at)` for published providers while omitting `document_storage_path`, `document_file_name`, and `verified_by`.
- **Private Storage Bucket (`provider-documents`)**:
  - Configured with `public = false`, `5 MB` file size limit, and allowed MIME types `application/pdf`, `image/jpeg`, `image/png`, `image/webp`. Accessible only to the owning user (`(storage.foldername(name))[1] = auth.uid()::text`) and platform staff (`moderator` / `admin`).
- **Indexes**: `idx_qualifications_provider_id (provider_id)`, `idx_qualifications_verification_status (verification_status)`

### 5.4 Entity 10: `public.portfolio_items` (Planned)
Work samples and completed projects showcased on a provider's profile.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE`
  - `service_id uuid NULL REFERENCES public.services(id) ON DELETE SET NULL`
  - `category_id uuid NULL REFERENCES public.categories(id) ON DELETE SET NULL`
- **Columns**:
  - `title_ar text NOT NULL`
  - `title_en text NULL`
  - `description_ar text NOT NULL`
  - `description_en text NULL`
  - `cover_image_url text NOT NULL`
  - `project_url text NULL`
  - `completed_at date NULL`
  - `sort_order integer NOT NULL DEFAULT 0`
  - `is_published boolean NOT NULL DEFAULT true`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Indexes**: `idx_portfolio_items_provider_sort (provider_id, is_published, sort_order)`

### 5.5 Entity 11: `public.service_requests` (Planned)
Transactional workflow connecting a service seeker (`customer_id`) with a service provider (`provider_id`) for a specific `service_id`.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `customer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT`
  - `provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE RESTRICT`
  - `service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT`
  - `location_id uuid NULL REFERENCES public.locations(id) ON DELETE SET NULL`
- **Columns**:
  - `status public.service_request_status NOT NULL DEFAULT 'pending'` (`'pending'`, `'accepted'`, `'declined'`, `'in_progress'`, `'completed'`, `'cancelled'`)
  - `request_details text NOT NULL CHECK (char_length(btrim(request_details)) >= 10)`
  - `proposed_budget numeric(12,2) NULL CHECK (proposed_budget IS NULL OR proposed_budget >= 0)`
  - `currency_code char(3) NOT NULL DEFAULT 'YER'`
  - `preferred_delivery_mode public.service_delivery_mode NULL`
  - `provider_response_note text NULL`
  - `responded_at timestamptz NULL`
  - `completed_at timestamptz NULL`
  - `cancelled_at timestamptz NULL`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Business Rule Integrity**:
  - Trigger `trg_service_requests_prevent_self_booking` ensures the customer (`customer_id`) cannot book their own `provider_profiles` (`provider.user_id <> customer_id`), even though a single account holds both customer and provider capabilities.
- **Indexes**:
  - `idx_service_requests_customer_status (customer_id, status, created_at DESC)`
  - `idx_service_requests_provider_status (provider_id, status, created_at DESC)`
  - `idx_service_requests_service_id (service_id)`

### 5.6 Entity 12: `public.reviews` (Planned)
Verified customer ratings and reviews tied strictly to completed `service_requests`.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `service_request_id uuid NOT NULL UNIQUE REFERENCES public.service_requests(id) ON DELETE RESTRICT`
  - `reviewer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT`
  - `provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE`
  - `service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT`
- **Columns**:
  - `rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5)`
  - `comment text NOT NULL CHECK (char_length(btrim(comment)) BETWEEN 5 AND 2000)`
  - `provider_reply text NULL`
  - `provider_replied_at timestamptz NULL`
  - `is_visible boolean NOT NULL DEFAULT true`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Verification Rule**:
  - `service_request_id` is `UNIQUE`, and an insert trigger/policy verifies that the referenced `service_requests` row has `status = 'completed'` and `customer_id = reviewer_id`.
- **Indexes**:
  - `idx_reviews_provider_visible_created (provider_id, is_visible, created_at DESC)`
  - `idx_reviews_service_visible (service_id, is_visible)`

### 5.7 Entity 13: `public.favorites` (Planned)
Saved providers or services bookmarked by an authenticated user.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
  - `provider_id uuid NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE`
  - `service_id uuid NULL REFERENCES public.services(id) ON DELETE CASCADE`
- **Columns**:
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Constraints & Indexes**:
  - Exclusive-arc check constraint: `CONSTRAINT chk_favorites_single_target CHECK ((provider_id IS NOT NULL AND service_id IS NULL) OR (provider_id IS NULL AND service_id IS NOT NULL))`
  - Partial unique index on provider favorites: `CREATE UNIQUE INDEX uq_favorites_user_provider ON public.favorites (user_id, provider_id) WHERE provider_id IS NOT NULL`
  - Partial unique index on service favorites: `CREATE UNIQUE INDEX uq_favorites_user_service ON public.favorites (user_id, service_id) WHERE service_id IS NOT NULL`

### 5.8 Entity 14: `public.reports` (Planned)
User-submitted moderation reports for providers, services, reviews, or requests.
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
  - `resolved_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL`
- **Columns**:
  - `target_type public.report_target_type NOT NULL` (`'provider'`, `'service'`, `'review'`, `'request'`)
  - `target_id uuid NOT NULL`
  - `reason_category public.report_reason_category NOT NULL` (`'inaccurate_credentials'`, `'inappropriate_content'`, `'spam_or_scam'`, `'harassment'`, `'other'`)
  - `details text NOT NULL CHECK (char_length(btrim(details)) BETWEEN 10 AND 2000)`
  - `status public.report_status NOT NULL DEFAULT 'open'` (`'open'`, `'under_review'`, `'resolved'`, `'dismissed'`)
  - `resolution_note text NULL`
  - `resolved_at timestamptz NULL`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Indexes**: `idx_reports_status_created (status, created_at DESC)`, `idx_reports_target (target_type, target_id)`

### 5.9 Entity 15: `public.notifications` (Planned)
In-app notifications delivered to a user account (`recipient_id`).
- **Primary Key**: `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
- **Foreign Keys**:
  - `recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
  - `actor_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL`
- **Columns**:
  - `type public.notification_type NOT NULL` (`'request_received'`, `'request_status_changed'`, `'review_received'`, `'verification_updated'`, `'system_announcement'`)
  - `title_ar text NOT NULL`
  - `title_en text NOT NULL`
  - `body_ar text NOT NULL`
  - `body_en text NOT NULL`
  - `entity_type text NULL`
  - `entity_id uuid NULL`
  - `action_url text NULL`
  - `is_read boolean NOT NULL DEFAULT false`
  - `read_at timestamptz NULL`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
- **Indexes**: `idx_notifications_recipient_unread (recipient_id, is_read, created_at DESC)`

---

## 6. Row Level Security (RLS) & Data Privacy Architecture

### 6.1 Implemented RLS Matrix (`20261110000005` & `20261110000010`)

| Table | `SELECT` Policy | `INSERT` Policy | `UPDATE` Policy | `DELETE` Policy |
|---|---|---|---|---|
| `locations` | Public if `is_active = true`, or Moderator/Admin | Admin only | Admin only | Admin only |
| `categories` | Public if `is_active = true`, or Moderator/Admin | Admin only | Admin only | Admin only |
| `subcategories` | Public if `is_active = true` AND parent category `is_active = true`, or Moderator/Admin | Admin only | Admin only | Admin only |
| `profiles` | **Owner (`auth.uid() = id`) or Moderator/Admin ONLY** | Owner (`auth.uid() = id`, `role = 'user'`) | Owner (`auth.uid() = id`) or Admin | Admin only |
| `provider_profiles` | Public if `is_published = true`, Owner (`user_id = auth.uid()`), or Moderator/Admin | Owner (`user_id = auth.uid()`, `verification_status = 'unverified'`) | Owner or Moderator/Admin | Owner or Admin |
| `services` | Public if `status = 'published'` AND `is_active = true` AND parent provider `is_published = true`, Provider Owner, or Moderator/Admin | Provider Owner | Provider Owner or Moderator/Admin | Provider Owner or Admin |

### 6.2 Protection of Sensitive User Information
1. **Strict Private `profiles` Row Access**:
   - `public.profiles` contains private account fields (`phone`, `role`, `preferred_locale`). Its `SELECT` policy (`profiles_select_own_or_staff`) restricts row visibility strictly to the authenticated account owner (`auth.uid() = id`) and platform staff (`moderator` / `admin`).
   - Public visitors and other users cannot query raw `public.profiles` rows.
   - Publicly visible user attribution (e.g., reviewer name and avatar) is served through the sanitized `public.public_profiles` view (`id`, `full_name`, `avatar_url`, `location_id`, `created_at`).
2. **Column-Level Privilege Escalation Triggers**:
   - `trg_protect_profile_privileged_columns` blocks any non-admin user from modifying `profiles.role` or `profiles.is_active` during a self-profile `UPDATE`.
   - `trg_protect_provider_privileged_columns` blocks any non-moderator/non-admin user from modifying `provider_profiles.verification_status` or `provider_profiles.verified_at`.
3. **Strict Prohibition on Client-Side `SUPABASE_SERVICE_ROLE_KEY`**:
   - [`src/lib/env.ts`](../src/lib/env.ts) enforces at module initialization that `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is never defined, and [`getServerServiceRoleKey()`](../src/lib/env.ts) throws immediately if ever called in a browser runtime (`typeof window !== "undefined"`).
