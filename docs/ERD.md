# Entity-Relationship Diagram (ERD) & Relationship Architecture — Dalilak

## 1. Architectural Identity & Dual-Mode Principle

Dalilak enforces a **Single Account, Dual Mode** identity model across **18 RLS-enabled PostgreSQL tables** (Migrations `20261110000001` through `20261128000035`):
1. **`auth.users` → `public.profiles` (`1 : 1` Mandatory)**: Every registered person receives one identity record in `public.profiles` (`full_name`, `email`, `avatar_url`, `bio`, `city`, `area`, `phone`, `contact_email`, `location_id`, `role`, `preferred_locale`, `is_active`, `account_status`). Every authenticated user can act as a **Service Seeker (Customer)** immediately.
2. **`public.profiles` → `public.provider_profiles` (`1 : 0..1` Optional)**: When a user offers services, a single row in `public.provider_profiles` (`user_id UNIQUE`) is linked to that account without creating separate credentials or duplicating general profile attributes.

---

## 2. Core Marketplace ERD (Identity, Catalog, Providers, Services, Requests & Reviews)

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "provisions 1:1"
  PROFILES ||--o| PROVIDER_PROFILES : "user_id (1:0..1)"
  LOCATIONS |o--o{ LOCATIONS : "parent_id (city -> district)"
  LOCATIONS |o--o{ PROFILES : "location_id"
  LOCATIONS |o--o{ PROVIDER_PROFILES : "location_id"
  LOCATIONS |o--o{ SERVICES : "location_id"

  CATEGORIES ||--o{ SUBCATEGORIES : "category_id"
  CATEGORIES |o--o{ PROVIDER_PROFILES : "primary_category_id"
  CATEGORIES ||--o{ SERVICES : "category_id"
  SUBCATEGORIES |o--o{ SERVICES : "composite FK (subcategory_id, category_id)"

  PROVIDER_PROFILES ||--o{ SERVICES : "provider_id"
  PROVIDER_PROFILES ||--o{ QUALIFICATIONS : "provider_id"
  PROFILES |o--o{ QUALIFICATIONS : "verified_by"
  PROVIDER_PROFILES ||--o{ PORTFOLIO_ITEMS : "provider_id"

  PROFILES ||--o{ SERVICE_REQUESTS : "customer_id"
  PROVIDER_PROFILES ||--o{ SERVICE_REQUESTS : "provider_id"
  SERVICES ||--o{ SERVICE_REQUESTS : "service_id"

  SERVICE_REQUESTS ||--o{ REQUEST_STATUS_HISTORY : "request_id"
  PROFILES ||--o{ REQUEST_STATUS_HISTORY : "changed_by"

  SERVICE_REQUESTS ||--o| REVIEWS : "service_request_id (1:0..1 completed)"
  PROFILES ||--o{ REVIEWS : "customer_id"
  PROVIDER_PROFILES ||--o{ REVIEWS : "provider_id"

  PROFILES {
    uuid id PK,FK
    text full_name
    text email
    text phone
    uuid location_id FK
    platform_role role
    boolean is_active
    text account_status
    uuid suspended_by FK
  }

  PROVIDER_PROFILES {
    uuid id PK
    uuid user_id UK,FK
    text slug UK
    text display_name
    uuid primary_category_id FK
    uuid location_id FK
    provider_delivery_preference delivery_preference
    provider_verification_status verification_status
    boolean is_available
    boolean is_published
  }

  LOCATIONS {
    uuid id PK
    uuid parent_id FK
    location_level level
    text slug UK
    text name_ar
    text name_en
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
    text name_ar
    text name_en
  }

  SERVICES {
    uuid id PK
    uuid provider_id FK
    uuid category_id FK
    uuid subcategory_id FK
    uuid location_id FK
    text slug UK
    service_pricing_model pricing_model
    numeric price_amount
    provider_delivery_preference delivery_type
    service_publication_status status
    boolean is_active
  }

  QUALIFICATIONS {
    uuid id PK
    uuid provider_id FK
    qualification_type credential_type
    qualification_verification_status verification_status
    text document_storage_path
    uuid verified_by FK
  }

  PORTFOLIO_ITEMS {
    uuid id PK
    uuid provider_id FK
    text title
    text description
    text image_url
    boolean is_published
  }

  SERVICE_REQUESTS {
    uuid id PK
    uuid customer_id FK
    uuid provider_id FK
    uuid service_id FK
    text delivery_type
    text status
    numeric agreed_amount
    text agreed_currency
    text payment_timing
  }

  REQUEST_STATUS_HISTORY {
    uuid id PK
    uuid request_id FK
    text previous_status
    text new_status
    uuid changed_by FK
  }

  REVIEWS {
    uuid id PK
    uuid service_request_id UK,FK
    uuid customer_id FK
    uuid provider_id FK
    smallint rating
    boolean is_visible
  }
```

---

## 3. Local Payments, Notifications, Auth OTP & Admin Governance ERD

```mermaid
erDiagram
  PROVIDER_PROFILES ||--o{ PROVIDER_PAYMENT_METHODS : "provider_id"
  SERVICE_REQUESTS ||--o{ PAYMENT_RECEIPTS : "request_id"
  PROFILES ||--o{ PAYMENT_RECEIPTS : "customer_id / uploaded_by / reviewed_by"
  PROVIDER_PROFILES ||--o{ PAYMENT_RECEIPTS : "provider_id"
  PROVIDER_PAYMENT_METHODS |o--o{ PAYMENT_RECEIPTS : "payment_method_id"

  PAYMENT_RECEIPTS ||--o{ PAYMENT_RECEIPT_AUDIT_LOGS : "receipt_id"
  SERVICE_REQUESTS ||--o{ PAYMENT_RECEIPT_AUDIT_LOGS : "request_id"
  PROFILES ||--o{ PAYMENT_RECEIPT_AUDIT_LOGS : "actor_id"

  PROFILES ||--o{ NOTIFICATIONS : "recipient_id"
  PROFILES ||--o{ ADMIN_ROLES : "user_id / assigned_by"
  PROFILES ||--o{ ADMIN_AUDIT_LOGS : "admin_id / target_user_id"

  PROVIDER_PAYMENT_METHODS {
    uuid id PK
    uuid provider_id FK
    text method_type
    text provider_name
    text beneficiary_name
    text account_identifier
    text currency_code
    boolean is_active
  }

  PAYMENT_RECEIPTS {
    uuid id PK
    uuid request_id FK
    uuid customer_id FK
    uuid provider_id FK
    uuid payment_method_id FK
    uuid uploaded_by FK
    uuid reviewed_by FK
    numeric transferred_amount
    text currency_code
    text receipt_storage_path
    text status
  }

  PAYMENT_RECEIPT_AUDIT_LOGS {
    uuid id PK
    uuid receipt_id FK
    uuid request_id FK
    uuid actor_id FK
    text action
    text previous_status
    text new_status
    numeric amount_snapshot
  }

  NOTIFICATIONS {
    uuid id PK
    uuid recipient_id FK
    text type
    text title
    text message
    uuid related_entity_id
    boolean is_read
  }

  ADMIN_ROLES {
    uuid id PK
    uuid user_id FK
    text role
    text[] permissions
    boolean is_active
    uuid assigned_by FK
  }

  ADMIN_AUDIT_LOGS {
    uuid id PK
    uuid admin_id FK
    uuid target_user_id FK
    text action_type
    text previous_status
    text new_status
    text reason
  }

  EMAIL_OTP_CHALLENGES {
    uuid id PK
    text email
    text purpose
    text code_hash
    text salt
    integer attempts
    integer max_attempts
    timestamptz expires_at
    timestamptz consumed_at
  }
```

---

## 4. Relationship Matrix & Referential Integrity Rules

| Relationship | Child Table | Foreign Key Column(s) | Parent Table | Cardinality | Integrity Rule / Rationale |
|---|---|---|---|---|---|
| **Auth → Profile** | `profiles` | `id` | `auth.users(id)` | `1 : 1` | `ON DELETE CASCADE` — Deleting an auth account removes its profile. |
| **Profile → Suspended By** | `profiles` | `suspended_by` | `profiles(id)` | `0..N : 0..1` | Tracks which administrator suspended the account. |
| **Profile → Provider Profile** | `provider_profiles` | `user_id` (`UNIQUE`) | `profiles(id)` | `1 : 0..1` | `ON DELETE CASCADE` — Single-account dual-mode enforcement. |
| **City → District** | `locations` | `parent_id` | `locations(id)` | `1 : 0..N` | `ON DELETE RESTRICT` — Preserves city hierarchy while districts exist. |
| **Location → Entities** | `profiles`, `provider_profiles`, `services` | `location_id` | `locations(id)` | `0..1 : 0..N` | `ON DELETE SET NULL` — Optional normalized geographic link. |
| **Category → Subcategories** | `subcategories` | `category_id` | `categories(id)` | `1 : 0..N` | `ON DELETE RESTRICT` — Prevents orphaned subcategories. |
| **Category + Subcategory → Services** | `services` | `(subcategory_id, category_id)` | `subcategories(id, category_id)` | `0..1 : 0..N` | **Composite FK** — Guarantees subcategory belongs to the service's category. |
| **Provider → Services / Portfolio / Qualifications** | `services`, `portfolio_items`, `qualifications` | `provider_id` | `provider_profiles(id)` | `1 : 0..N` | `ON DELETE CASCADE` — Provider-owned catalog, work samples, and credentials. |
| **Provider → Payment Methods** | `provider_payment_methods` | `provider_id` | `provider_profiles(id)` | `1 : 0..N` | Local transfer accounts (banks, wallets, remittance) configured by the provider. |
| **Customer, Provider & Service → Request** | `service_requests` | `customer_id`, `provider_id`, `service_id` | `profiles(id)`, `provider_profiles(id)`, `services(id)` | `1 : 0..N` | Preserves booking records; trigger prevents self-booking. |
| **Request → Status History** | `request_status_history` | `request_id`, `changed_by` | `service_requests(id)`, `profiles(id)` | `1 : 0..N` | Immutable timeline of every status transition. |
| **Completed Request → Review** | `reviews` | `service_request_id` (`UNIQUE`), `customer_id`, `provider_id` | `service_requests(id)`, `profiles(id)`, `provider_profiles(id)` | `1 : 0..1` | At most one verified review per **completed** service request. |
| **Request → Payment Receipts** | `payment_receipts` | `request_id`, `customer_id`, `provider_id`, `payment_method_id`, `uploaded_by`, `reviewed_by` | `service_requests`, `profiles`, `provider_profiles`, `provider_payment_methods` | `1 : 0..N` | Tracks customer transfer proof uploads (private `payment-receipts` bucket) and provider reviews. |
| **Receipt → Receipt Audit Logs** | `payment_receipt_audit_logs` | `receipt_id`, `request_id`, `actor_id` | `payment_receipts`, `service_requests`, `profiles` | `1 : 0..N` | Traceable audit log of receipt uploads, confirmations, and rejections. |
| **Profile → Notifications** | `notifications` | `recipient_id` | `profiles(id)` | `1 : 0..N` | `ON DELETE CASCADE` — Recipient-scoped in-app alerts. |
| **Profile → Admin Roles & Audit Logs** | `admin_roles`, `admin_audit_logs` | `user_id`/`assigned_by`, `admin_id`/`target_user_id` | `profiles(id)` | `1 : 0..N` | Tracks explicit administrative role assignments and account suspension history. |
| **Standalone Auth OTP Table** | `email_otp_challenges` | *(keyed by `email` + `purpose`)* | — | Standalone | RLS-locked strictly to `service_role`; stores HMAC-hashed 4-digit OTP challenges. |
