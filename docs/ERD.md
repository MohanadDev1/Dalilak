# Entity-Relationship Diagram (ERD) & Relationship Architecture — Dalilak

## 1. Architectural Identity & Dual-Mode Principle

Dalilak enforces a **Single Account, Dual Mode** identity architecture:
1. **`auth.users` → `public.profiles` (1:1 Mandatory)**: Every registered person has a single identity record in `public.profiles` containing general account attributes (`full_name`, `avatar_url`, `phone`, `location_id`, `role`, `preferred_locale`). By default, any authenticated user can immediately act as a **Service Seeker (Customer)**.
2. **`public.profiles` → `public.provider_profiles` (1:0..1 Optional)**: When a user chooses to offer services, a single row in `public.provider_profiles` (`user_id UNIQUE REFERENCES public.profiles(id)`) is created for that same account. General user fields are never duplicated inside `provider_profiles`.

---

## 2. Implemented Database Foundation ERD (Task T-005)

The diagram below shows the **6 core foundation entities** (`locations`, `profiles`, `provider_profiles`, `categories`, `subcategories`, `services`) implemented in `supabase/migrations/20261110000001_*.sql` through `20261110000005_*.sql`:

```mermaid
erDiagram
  AUTH_USERS {
    uuid id PK
    text email UK
    jsonb raw_user_meta_data
    timestamptz created_at
  }

  LOCATIONS {
    uuid id PK
    uuid parent_id FK "Nullable self-FK (city -> district)"
    location_level level "city | district"
    text slug UK
    text name_ar
    text name_en
    char country_code "Default YE"
    numeric latitude "Nullable"
    numeric longitude "Nullable"
    integer sort_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  PROFILES {
    uuid id PK,FK "References auth.users(id)"
    text full_name
    text avatar_url "Nullable"
    text phone "Nullable (Protected by RLS)"
    uuid location_id FK "Nullable -> locations(id)"
    platform_role role "user | moderator | admin"
    text preferred_locale "ar | en"
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  PROVIDER_PROFILES {
    uuid id PK
    uuid user_id UK,FK "1:1 -> profiles(id)"
    text slug UK
    text display_name
    text headline_ar "Nullable"
    text headline_en "Nullable"
    text bio_ar "Nullable"
    text bio_en "Nullable"
    uuid primary_category_id FK "Nullable -> categories(id)"
    uuid location_id FK "Nullable -> locations(id)"
    smallint years_of_experience "0..70"
    provider_verification_status verification_status "unverified | pending | verified | rejected"
    timestamptz verified_at "Nullable"
    boolean is_available
    boolean is_published
    timestamptz created_at
    timestamptz updated_at
  }

  CATEGORIES {
    uuid id PK
    text slug UK
    text name_ar UK
    text name_en UK
    text description_ar "Nullable"
    text description_en "Nullable"
    text icon_name "Nullable"
    integer sort_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  SUBCATEGORIES {
    uuid id PK
    uuid category_id FK "References categories(id)"
    text slug UK
    text name_ar
    text name_en
    text description_ar "Nullable"
    text description_en "Nullable"
    integer sort_order
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  SERVICES {
    uuid id PK
    uuid provider_id FK "References provider_profiles(id)"
    uuid category_id FK "References categories(id)"
    uuid subcategory_id FK "Nullable composite FK (subcategory_id, category_id)"
    uuid location_id FK "Nullable -> locations(id)"
    text slug UK
    text title_ar
    text title_en "Nullable"
    text description_ar
    text description_en "Nullable"
    service_pricing_model pricing_model "fixed | hourly | starting_at | custom_quote"
    numeric price_amount "Nullable when custom_quote"
    char currency_code "Default YER"
    service_delivery_mode delivery_mode "onsite | remote | office | hybrid"
    boolean is_active
    timestamptz created_at
    timestamptz updated_at
  }

  AUTH_USERS ||--|| PROFILES : "provisions 1:1"
  PROFILES ||--o| PROVIDER_PROFILES : "activates optional 1:0..1"
  LOCATIONS |o--o{ LOCATIONS : "parent city contains districts"
  LOCATIONS |o--o{ PROFILES : "resides in"
  LOCATIONS |o--o{ PROVIDER_PROFILES : "operates in"
  LOCATIONS |o--o{ SERVICES : "delivered in"
  CATEGORIES ||--o{ SUBCATEGORIES : "groups"
  CATEGORIES |o--o{ PROVIDER_PROFILES : "primary specialization"
  CATEGORIES ||--o{ SERVICES : "classifies"
  SUBCATEGORIES |o--o{ SERVICES : "refines (composite FK)"
  PROVIDER_PROFILES ||--o{ SERVICES : "offers"
```

---

## 3. Complete 15-Entity Platform ERD (Foundation + Planned Domain Entities)

The diagram below illustrates all **15 core marketplace entities** across the full platform lifecycle (Entities `1–6` implemented in T-005 migrations; Entities `7–15` specified for subsequent feature tasks):

```mermaid
erDiagram
  PROFILES ||--o| PROVIDER_PROFILES : "user_id (1:0..1)"
  LOCATIONS |o--o{ LOCATIONS : "parent_id (city -> district)"
  LOCATIONS |o--o{ PROFILES : "location_id"
  LOCATIONS |o--o{ PROVIDER_PROFILES : "location_id"
  LOCATIONS |o--o{ SERVICES : "location_id"
  LOCATIONS |o--o{ SERVICE_REQUESTS : "location_id"

  CATEGORIES ||--o{ SUBCATEGORIES : "category_id"
  CATEGORIES |o--o{ PROVIDER_PROFILES : "primary_category_id"
  CATEGORIES ||--o{ SERVICES : "category_id"
  SUBCATEGORIES |o--o{ SERVICES : "subcategory_id + category_id"

  CATEGORIES |o--o{ SKILLS : "category_id"
  PROVIDER_PROFILES ||--o{ PROVIDER_SKILLS : "provider_id"
  SKILLS ||--o{ PROVIDER_SKILLS : "skill_id"

  PROVIDER_PROFILES ||--o{ QUALIFICATIONS : "provider_id"
  PROFILES |o--o{ QUALIFICATIONS : "verified_by"

  PROVIDER_PROFILES ||--o{ PORTFOLIO_ITEMS : "provider_id"
  SERVICES |o--o{ PORTFOLIO_ITEMS : "service_id"
  CATEGORIES |o--o{ PORTFOLIO_ITEMS : "category_id"

  PROVIDER_PROFILES ||--o{ SERVICES : "provider_id"

  PROFILES ||--o{ SERVICE_REQUESTS : "customer_id (seeker)"
  PROVIDER_PROFILES ||--o{ SERVICE_REQUESTS : "provider_id"
  SERVICES ||--o{ SERVICE_REQUESTS : "service_id"

  SERVICE_REQUESTS ||--o| REVIEWS : "service_request_id (1:0..1 verified)"
  PROFILES ||--o{ REVIEWS : "reviewer_id"
  PROVIDER_PROFILES ||--o{ REVIEWS : "provider_id"
  SERVICES ||--o{ REVIEWS : "service_id"

  PROFILES ||--o{ FAVORITES : "user_id"
  PROVIDER_PROFILES |o--o{ FAVORITES : "provider_id"
  SERVICES |o--o{ FAVORITES : "service_id"

  PROFILES ||--o{ REPORTS : "reporter_id"
  PROFILES |o--o{ REPORTS : "resolved_by"

  PROFILES ||--o{ NOTIFICATIONS : "recipient_id"
  PROFILES |o--o{ NOTIFICATIONS : "actor_id"

  PROFILES {
    uuid id PK
    text full_name
    uuid location_id FK
    platform_role role
  }

  PROVIDER_PROFILES {
    uuid id PK
    uuid user_id UK,FK
    text slug UK
    text display_name
    uuid primary_category_id FK
    uuid location_id FK
    provider_verification_status verification_status
  }

  LOCATIONS {
    uuid id PK
    uuid parent_id FK
    location_level level
    text slug UK
  }

  CATEGORIES {
    uuid id PK
    text slug UK
    text name_ar UK
    text name_en UK
  }

  SUBCATEGORIES {
    uuid id PK
    uuid category_id FK
    text slug UK
  }

  SERVICES {
    uuid id PK
    uuid provider_id FK
    uuid category_id FK
    uuid subcategory_id FK
    uuid location_id FK
    text slug UK
    service_pricing_model pricing_model
    service_delivery_mode delivery_mode
  }

  SKILLS {
    uuid id PK
    uuid category_id FK
    text slug UK
    text name_ar UK
    text name_en UK
  }

  PROVIDER_SKILLS {
    uuid id PK
    uuid provider_id FK
    uuid skill_id FK
    skill_proficiency_level proficiency_level
  }

  QUALIFICATIONS {
    uuid id PK
    uuid provider_id FK
    qualification_type credential_type
    qualification_verification_status verification_status
    uuid verified_by FK
  }

  PORTFOLIO_ITEMS {
    uuid id PK
    uuid provider_id FK
    uuid service_id FK
    uuid category_id FK
  }

  SERVICE_REQUESTS {
    uuid id PK
    uuid customer_id FK
    uuid provider_id FK
    uuid service_id FK
    uuid location_id FK
    service_request_status status
  }

  REVIEWS {
    uuid id PK
    uuid service_request_id UK,FK
    uuid reviewer_id FK
    uuid provider_id FK
    uuid service_id FK
    smallint rating
  }

  FAVORITES {
    uuid id PK
    uuid user_id FK
    uuid provider_id FK
    uuid service_id FK
  }

  REPORTS {
    uuid id PK
    uuid reporter_id FK
    report_target_type target_type
    uuid target_id
    report_status status
    uuid resolved_by FK
  }

  NOTIFICATIONS {
    uuid id PK
    uuid recipient_id FK
    uuid actor_id FK
    notification_type type
    boolean is_read
  }
```

---

## 4. Relationship Matrix & Referential Integrity Rules

| Relationship | Source Table (Child) | Foreign Key Column(s) | Target Table (Parent) | Cardinality | `ON DELETE` Action | Integrity Rationale |
|---|---|---|---|---|---|---|
| **Auth Identity → Profile** | `profiles` | `id` | `auth.users(id)` | `1 : 1` | `CASCADE` | Deleting the auth account removes the user's profile and dependent records. |
| **Profile → Provider Profile** | `provider_profiles` | `user_id` (`UNIQUE`) | `profiles(id)` | `1 : 0..1` | `CASCADE` | Enforces the single-account dual-mode rule without duplicating user identity fields. |
| **City → District Hierarchy** | `locations` | `parent_id` | `locations(id)` | `1 : 0..N` | `RESTRICT` | Prevents deleting a parent city while child districts still reference it. |
| **Location → Profile / Provider / Service** | `profiles`, `provider_profiles`, `services` | `location_id` | `locations(id)` | `0..1 : 0..N` | `SET NULL` | Deactivating or removing an optional location never destroys user or service records. |
| **Category → Subcategories** | `subcategories` | `category_id` | `categories(id)` | `1 : 0..N` | `RESTRICT` | Prevents deleting a category that still has subcategories attached. |
| **Category → Services** | `services` | `category_id` | `categories(id)` | `1 : 0..N` | `RESTRICT` | Prevents deleting a category that has active/historical services. |
| **Subcategory + Category → Services** | `services` | `(subcategory_id, category_id)` | `subcategories(id, category_id)` | `0..1 : 0..N` | `RESTRICT` | **Composite FK**: guarantees that if `subcategory_id` is set on a service, that subcategory belongs to `services.category_id`. |
| **Provider → Services** | `services` | `provider_id` | `provider_profiles(id)` | `1 : 0..N` | `CASCADE` | A provider may offer multiple services; removing the provider profile removes its services. |
| **Provider ↔ Skills (Planned)** | `provider_skills` | `provider_id`, `skill_id` | `provider_profiles(id)`, `skills(id)` | `M : N` | `CASCADE` | Normalized join table with `UNIQUE (provider_id, skill_id)`. |
| **Provider → Qualifications (Planned)** | `qualifications` | `provider_id` | `provider_profiles(id)` | `1 : 0..N` | `CASCADE` | Stores academic degrees and professional certificates per provider. |
| **Provider → Portfolio Items (Planned)** | `portfolio_items` | `provider_id`, `service_id` | `provider_profiles(id)`, `services(id)` | `1 : 0..N` | `CASCADE` / `SET NULL` | Portfolio items belong to a provider and optionally reference a specific service. |
| **Customer & Provider → Service Requests (Planned)** | `service_requests` | `customer_id`, `provider_id`, `service_id` | `profiles(id)`, `provider_profiles(id)`, `services(id)` | `1 : 0..N` | `RESTRICT` | Preserves transactional history of service requests between seeker and provider. |
| **Completed Request → Verified Review (Planned)** | `reviews` | `service_request_id` (`UNIQUE`) | `service_requests(id)` | `1 : 0..1` | `RESTRICT` | Enforces that every review is backed by at most one completed service request. |
| **User → Favorites (Planned)** | `favorites` | `user_id`, `provider_id`, `service_id` | `profiles(id)`, `provider_profiles(id)`, `services(id)` | `1 : 0..N` | `CASCADE` | Exclusive-arc check constraint ensures each favorite targets either a provider or a service. |
| **User → Reports (Planned)** | `reports` | `reporter_id`, `resolved_by` | `profiles(id)` | `1 : 0..N` | `CASCADE` / `SET NULL` | Tracks user-submitted moderation reports and moderator resolutions. |
| **User → Notifications (Planned)** | `notifications` | `recipient_id`, `actor_id` | `profiles(id)` | `1 : 0..N` | `CASCADE` / `SET NULL` | Delivers in-app notifications to the recipient profile. |
