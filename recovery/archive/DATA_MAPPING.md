# Dalilak — Source-to-Target Data, Auth, Storage & Permission Mapping

> **Baseline:** 54 SQL migrations (`supabase/migrations/20261110000001` – `20261205000063`)  
> **Target:** PostgreSQL 17 + Laravel 13 Modular Monolith (`backend/`)  
> **Live Production Verification Status:** **UNVERIFIED** (derived from repository migrations; live Supabase schema diff & row-count check pending direct DB access in WP10/pre-WP02).

---

## 1. Database Engine, Schemas, Extensions, Enums & Sequences

| Object Category | Supabase Source | Laravel Target (PostgreSQL 17) | Migration Action |
|---|---|---|---|
| **Extensions** | `pgcrypto`, `pg_trgm` | `pgcrypto`, `pg_trgm` (enabled in WP02 migration `0001`) | Keep native PG extensions unchanged |
| **Schemas** | `public`, `auth`, `storage`, `app_private` | `public` (+ optional `app_private` for retained internal SQL helpers; **remove** `auth` & `storage` dependencies) | Replace `auth.users` FK with `public.users`; replace `storage.objects` with Laravel Flysystem + DB path columns |
| **Enums (9)** | `platform_role` (`user`, `moderator`, `admin`)<br>`location_level` (`city`, `district`)<br>`provider_verification_status` (`unverified`, `pending`, `verified`, `rejected`)<br>`service_pricing_model` (`fixed`, `hourly`, `starting_at`, `custom_quote`)<br>`service_delivery_mode` (`onsite`, `remote`, `office`, `hybrid`)<br>`provider_delivery_preference` (`in_person`, `remote`, `both`)<br>`qualification_type` (`academic_degree`, `professional_license`, `certificate`, `training`)<br>`qualification_verification_status` (`pending`, `verified`, `rejected`)<br>`service_publication_status` (`draft`, `published`, `inactive`) | Preserve all 9 native PostgreSQL `ENUM` types with identical labels & ordering | Create identically in WP02 base migration so PG data import is lossless |
| **Sequences (3)** | `public.dispute_case_number_seq` (`DSP-YYYY-NNNNNN`)<br>`public.safety_report_number_seq` (`RPT-YYYY-NNNNNN`)<br>`public.trust_violation_code_seq` (`TVL-YYYY-NNNNNN`) | Preserve all 3 native PG sequences | Advance each sequence to `MAX(parsed_seq) + 1` in WP10 cutover |

---

## 2. Authentication, Identity, Password & Session Mapping

### 2.1 User & Credential Preservation (`auth.users` → `public.users`)

| Supabase Source (`auth.*`) | Target (`public.*`) | Preservation & Security Rule |
|---|---|---|
| `auth.users.id` (`uuid`) | `public.users.id` (`uuid` PK, no auto-increment) | **1:1 UUID preserved**; `public.profiles.id` FK re-pointed from `auth.users(id)` to `public.users(id)` (`ON DELETE CASCADE`) |
| `auth.users.email` | `public.users.email` (`citext`/lowercase `UNIQUE NOT NULL`) | Normalized lowercase; synced transactionally to `profiles.email` (replacing `on_auth_user_email_updated` trigger) |
| `auth.users.encrypted_password` | `public.users.password` (`text`) | Supabase GoTrue uses bcrypt (`$2a$` / `$2b$`), which PHP `password_verify()` & Laravel `BcryptHasher` verify **natively** — zero forced password resets! Verify hash prefix distribution during WP10 rehearsal. |
| `auth.users.email_confirmed_at` | `public.users.email_verified_at` (`timestamptz`) | Preserved verbatim; unconfirmed users cannot log in until signup OTP verified |
| `auth.users.raw_user_meta_data` | Transactional fields in `public.profiles` (`full_name`, `preferred_locale`, `terms_accepted_at`, `terms_version`, `service_policy_version`) | Eliminates Supabase `on_auth_user_created` trigger dependency; created atomically inside Laravel `RegisterUserAction` |
| `auth.users.banned_until` | `public.profiles.is_active` + `account_status` + `suspended_*` + `users.banned_until` | Enforced fail-closed by Laravel `EnsureAccountActive` middleware and auth login/OTP services |
| `auth.users.last_sign_in_at`, `created_at`, `updated_at` | `public.users.last_sign_in_at`, `created_at`, `updated_at` | Preserved verbatim |
| `auth.sessions` & `auth.refresh_tokens` | `public.personal_access_tokens` (Laravel Sanctum) + Next.js HttpOnly `dalilak_session` cookie | Not migrated across cutover (users re-authenticate cleanly after cutover, or short maintenance window); admin suspension immediately deletes all `personal_access_tokens` for `tokenable_id` (replaces `revoke_user_auth_sessions` RPC) |
| `public.email_otp_challenges` | `public.email_otp_challenges` (unchanged schema) | Exact 4-digit salted HMAC-SHA256 formula (`salt:email:purpose:code` with `OTP_HASH_SECRET`), 5 min expiry, 5 max attempts, 60s cooldown, 5/hr limit, atomic `FOR UPDATE` attempt increment |
| `auth.identities` (OAuth) | Not active in UI (`auth/callback` preserved for signed Laravel email/recovery links) | Verify `SELECT count(*) FROM auth.identities WHERE provider != 'email'` during WP10 discovery; if >0, extend `user_identities` table before cutover |

### 2.2 New Laravel Platform Tables (Created in WP02)

- `public.users` (UUID PK replacing `auth.users`)
- `public.personal_access_tokens` (Sanctum hashed tokens with `uuid` `tokenable_id`, abilities `['session:active']` or `['auth:reset-password']`, `expires_at`)
- `public.jobs`, `public.job_batches`, `public.failed_jobs` (queue fallback/dead-letter persistence alongside Redis primary queue)
- `public.cache`, `public.cache_locks` (optional DB fallback if Redis unavailable)

---

## 3. Complete Table & View Mapping (41 Tables + 2 Views)

All 41 `public.*` tables retain their exact table names, UUID primary keys, column names, types, constraints, and indexes to guarantee 1:1 data migration fidelity and minimal cognitive drift across WP02–WP10.

| # | Source Table / View (`public.*`) | Cols / FKs / Indexes | Target Laravel Module | WP | Key Constraints, Triggers & Migration Notes |
|---|---|---|---|---|---|
| 1 | `profiles` | 24 / 2 / 8 | `Auth`, `Users` | WP03 | PK `id`→`users(id)`; `terms_accepted_at`/`terms_version`/`service_policy_version` (`061`); `account_status`/`is_active`; keep privileged-column protection logic in Laravel + DB check |
| 2 | `email_otp_challenges` | 10 / 0 / 2 | `Auth` | WP03 | Server-only; purposes `signup`/`recovery`; atomic `FOR UPDATE` verification (`verify_or_increment_otp_attempt`) |
| 3 | `locations` | 13 / 1 / 6 | `Catalog` | WP04 | Self-FK `parent_id`; `location_level` (`city`/`district`); `display_order` atomic swap |
| 4 | `categories` | 11 / 0 / 3 | `Catalog` | WP04 | Unique `slug`; `display_order` atomic swap; seeded 5 main categories |
| 5 | `subcategories` | 11 / 1 / 4 | `Catalog` | WP04 | Composite unique `(id, category_id)` referenced by `services`; seeded 21 subcategories |
| 6 | `provider_profiles` | 36 / 3 / 16 | `Providers` | WP04 | Unique `user_id` & `slug`; verification, KYC status (`053`), terms & service restrictions (`054`); `pg_trgm` search indexes |
| 7 | `qualifications` | 14 / 2 / 4 | `Providers` | WP04 | Private `document_path` (`provider-documents`); admin verification audit |
| 8 | `services` | 28 / 4 / 15 | `Services` | WP04 | Composite FK `(subcategory_id, category_id)`; publication gating (`draft`/`published`/`inactive`); `pg_trgm` indexes; rewrite `image_urls` in WP10 |
| 9 | `portfolio_items` | 8 / 1 / 3 | `Portfolio` | WP04 | Owner-scoped; rewrite `image_url` in WP10 |
| 10 | `provider_favorites` | 3 / 2 / 2 | `Favorites` | WP04 | Composite unique `(user_id, provider_id)`; strictly user-private (zero admin access) |
| 11 | `provider_identity_submissions` | 31 / 4 / 7 | `IdentityVerification` | WP05 | Full KYC state machine, assignment, decision, retention purge timestamps |
| 12 | `provider_identity_documents` | 14 / 3 / 3 | `IdentityVerification` | WP05 | Private `storage_path`, SHA-256, EXIF-stripped metadata, `purged_at` |
| 13 | `provider_identity_screening_jobs` | 18 / 2 / 5 | `IdentityVerification` | WP05 | Idempotency key, retry bounds, `FOR UPDATE SKIP LOCKED` job claiming + Laravel Queue dispatch |
| 14 | `provider_identity_audit_logs` | 11 / 3 / 3 | `IdentityVerification` | WP05 | **Append-only immutable** (retain PG immutability trigger); records `document_previewed` before byte stream |
| 15 | `provider_payment_methods` | 13 / 1 / 2 | `Payments` | WP05 | Local Yemen transfer channels (`YER`/`SAR`/`USD`), active flag used by Readiness Engine |
| 16 | `payment_receipts` | 26 / 6 / 10 | `Payments` | WP05 | Private `receipt_storage_path`; advisory-lock duplicate pending guard (`063`); atomic review & payment gate; direct `UPDATE` forbidden |
| 17 | `payment_receipt_audit_logs` | 12 / 3 / 3 | `Payments` | WP05 | **Append-only immutable** (retain PG immutability trigger) |
| 18 | `service_requests` | 54 / 6 / 18 | `Requests` | WP06 | 8 statuses, financial agreement, payment gate totals, delivery/dispute/deadline fields; self-booking guard; advisory-lock duplicate active guard (`062`); direct `DELETE` forbidden |
| 19 | `request_status_history` | 10 / 2 / 2 | `Requests` | WP06 | **Append-only** status transition log including system auto-cancel actor & reason |
| 20 | `request_deliveries` | 15 / 4 / 4 | `Delivery` | WP06 | Supports files, HTTPS external links (max 5), and in-person attendance proof; versioned rounds |
| 21 | `request_delivery_files` | 10 / 3 / 3 | `Delivery` | WP06 | Private `storage_path`, SHA-256, MIME, cumulative size enforcement (max 5 files, 10 MB/file, 25 MB total) |
| 22 | `request_deadline_extensions` | 15 / 3 / 4 | `Deadlines` | WP06 | Bilateral request/approve/reject extension workflow |
| 23 | `request_deadline_reminders` | 9 / 3 / 4 | `Deadlines` | WP07 | Deduplication ledger for scheduled deadline reminder notifications |
| 24 | `request_messages` | 6 / 2 / 3 | `Chat` | WP06 | Ephemeral (`max 2000 chars`, `max 500/order`, unique `client_message_id` per request/sender); **zero admin access**; purged on terminal status |
| 25 | `request_chat_read_states` | 5 / 3 / 2 | `Chat` | WP06 | Composite PK `(request_id, user_id)`; purged with messages on terminal status |
| 26 | `reviews` | 11 / 4 / 5 | `Reviews` | WP06 | Unique `request_id`; completed-request guard; admin hide/unhide cannot mutate rating/comment/customer |
| 27 | `notifications` | 8 / 1 / 6 | `Notifications` | WP06 | Recipient-scoped bilingual notifications + deep-link metadata |
| 28 | `request_disputes` | 31 / 6 / 12 | `Disputes` | WP07 | Case code `DSP-YYYY-NNNNNN`; freezes request timers; appeal & resolution metadata |
| 29 | `dispute_case_entries` | 9 / 2 / 2 | `Disputes` | WP07 | **Append-only** timeline of participant responses & admin actions |
| 30 | `dispute_case_evidence` | 12 / 3 / 3 | `Disputes` | WP07 | Private `storage_path`, SHA-256, anti-polyglot validation, preservation hold |
| 31 | `safety_reports` | 21 / 4 / 6 | `SafetyReports` | WP07 | Case code `RPT-YYYY-NNNNNN`; independent from order disputes |
| 32 | `safety_report_events` | 8 / 2 / 2 | `SafetyReports` | WP07 | **Append-only** report moderation trail |
| 33 | `trust_violation_ledger` | 26 / 6 / 8 | `Trust` | WP07 | **Append-only immutable** (`TVL-YYYY-NNNNNN`); reversal rows prevent double-deduction & negative credits (`060`) |
| 34 | `user_trust_restrictions` | 14 / 3 / 5 | `Trust` | WP07 | User-scoped progressive restrictions across customer/provider modes with `expires_at` reconciliation |
| 35 | `admin_roles` | 9 / 2 / 2 | `Admin` | WP08 | Unique `user_id`; roles `super_admin`/`admin`/`support_admin`; JSONB `permissions`; deactivated row blocks fallback to `profiles.role` |
| 36 | `admin_audit_logs` | 8 / 2 / 3 | `Admin` | WP08 | **Append-only immutable** user/account moderation audit trail |
| 37 | `admin_activity_logs` | 9 / 1 / 4 | `Admin` | WP08 | **Append-only immutable** platform-wide admin action audit trail (`audit:read`) |
| 38 | `platform_settings` | 6 / 1 / 1 | `Admin` | WP08 | Key-value JSONB (`request_auto_cancel_days`, `request_policy`, `transaction_deadline_policy`, `local_payment_policy`, `operations_policy`, `identity_verification_policy`, `trust_enforcement_policy`) |
| 39 | `platform_setting_audit_logs` | 6 / 2 / 2 | `Admin` | WP08 | **Append-only immutable** setting change history |
| 40 | `system_announcements` | 12 / 1 / 3 | `Admin` | WP08 | Broadcast/targeted admin announcements delivered into `notifications` |
| 41 | `ai_usage_logs` | 15 / 1 / 4 | `AI` | WP08 | Token counts, estimated USD spend, latency, model, status, budget-cap queries |
| V1 | `public_profiles` (View) | sanitized columns | `Users`, `Catalog` | WP03/04 | Preserve view or Eloquent `PublicProfileResource` exposing only safe public fields (never email/phone/suspension notes) |
| V2 | `public_qualifications` (View) | sanitized columns | `Providers` | WP04 | Exposes verified/public qualification metadata without private `document_path` |

---

## 4. Disposition of All 205 SQL Functions & 76 Triggers

In Supabase, business logic had to live inside `SECURITY DEFINER` RPCs because clients talked directly to PostgREST. In Laravel, **all application entrypoints pass through authenticated PHP controllers, policies, and transactional domain services**. Disposition strategy:

| Category | Count | Target Disposition | Rationale |
|---|---|---|---|
| **Retained PostgreSQL Query / Search Functions** | ~12 | Keep in PostgreSQL (`search_marketplace`, `app_private.normalize_search_text`, `service_search_doc`, `provider_search_doc`, `token_coverage`, `token_patterns`, `location_matches`, `escape_like`, `escape_ilike`, `sanitize_search_array`, `immutable_array_text`) | Preserves exact Arabic/English `pg_trgm` trigram ranking, city alias matching, and GIN index usage with zero performance regression |
| **Retained DB Integrity & Immutability Triggers** | ~35 (subset of 76 triggers) | Keep in PostgreSQL: `updated_at` timestamps, immutability triggers on all 6 append-only audit/ledger tables, composite/state invariants, self-booking check, sequence case-number generators, duplicate active request (`062`) & duplicate pending receipt (`063`) advisory-lock guards | Guarantees defense-in-depth data integrity even against bugs or direct DB maintenance scripts |
| **Replaced Auth/Supabase-Coupled Triggers** | ~4 | Remove `on_auth_user_created`, `on_auth_user_email_updated`, and `auth.uid()`-dependent triggers (`trg_protect_*_privileged_columns` relying on `auth.uid()` nullability) → enforce via Laravel explicit fillable whitelists, FormRequests, Policies, and DB column-level constraints | Eliminates `auth.uid()` runtime dependency while preventing mass-assignment/privilege escalation |
| **Migrated Domain & Admin RPCs (99 called from `src/`)** | 99 | Implement as transactional Laravel Service/Action classes using `DB::transaction()` + `lockForUpdate()` / `pg_advisory_xact_lock()`:<br>- Auth/OTP (3): `get_auth_user_for_otp`, `verify_or_increment_otp_attempt`, `revoke_user_auth_sessions`<br>- Catalog/Providers/Search (4): `search_marketplace` (retained SQL), `accept_provider_terms`, `get_public_provider_contact`, `get_recommendation_signals`<br>- Identity KYC (5): `submit_provider_identity_verification`, `get_provider_own_identity_status`, `claim_identity_screening_jobs`, `complete_identity_screening_job`, `admin_record_identity_document_preview`<br>- Payments (3): `propose_request_financial_agreement`, `approve_request_financial_agreement`, `review_payment_receipt_atomic`<br>- Requests/Delivery/Deadlines/Chat (12): `start_service_request_execution`, `submit_request_delivery`, `request_delivery_revision`, `confirm_request_delivery_and_complete`, `get_request_counterpart_profile`, `get_transaction_deadline_policy`, `request_stage_deadline_extension`, `respond_stage_deadline_extension`, `send_order_chat_message`, `mark_order_chat_read`, `get_order_chat_unread_counts`, `cancel_expired_pending_service_requests`<br>- Disputes/Safety/Trust/Cron (12): `open_request_dispute`, `submit_dispute_participant_response`, `attach_dispute_evidence`, `request_dispute_appeal`, `submit_safety_report`, `get_my_trust_center`, `get_public_provider_trust_metrics`, `evaluate_user_trust_capability`, `request_trust_violation_appeal`, `process_transaction_deadlines_and_reminders`, `reconcile_expired_trust_enforcements`, `get_daily_ai_spend_usd`<br>- Admin Operations (60 `admin_*` + `get_admin_platform_stats`) | Moves procedural PL/pgSQL business logic into testable, typed, auditable PHP 8.4 domain services while keeping atomic DB locks where concurrency matters |
| **Internal RLS/Helper SQL Functions** | ~90 | Retire Supabase-only `is_active_admin()`, `has_admin_permission()`, `is_account_active()` RLS helpers once PostgREST is gone; enforce equivalent rules in Laravel `AdminRbacService` & Policies | Removes PostgREST/JWT claim coupling cleanly |

---

## 5. Storage Buckets & File Reference Mapping (8 Buckets)

| # | Supabase Bucket | Visibility | Max Size | Allowed MIME Types | Target Laravel Disk & Path Prefix | Access & URL Rewrite Rule |
|---|---|---|---|---|---|---|
| 1 | `avatars` | Public | 2 MB | `image/jpeg`, `image/png`, `image/webp` | `public_media` / `avatars/{user_id}/{uuid}.{ext}` | Public CDN/storage URL; rewrite `profiles.avatar_url` origin in WP10 |
| 2 | `service-images` | Public | 5 MB | `image/jpeg`, `image/png`, `image/webp` | `public_media` / `service-images/{user_id}/{uuid}.{ext}` | Public CDN/storage URL; rewrite `services.image_urls` array in WP10 |
| 3 | `portfolio` | Public | 5 MB | `image/jpeg`, `image/png`, `image/webp` | `public_media` / `portfolio/{user_id}/{uuid}.{ext}` | Public CDN/storage URL; rewrite `portfolio_items.image_url` in WP10 |
| 4 | `provider-documents` | **Private** | 5 MB | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | `private_vault` / `provider-documents/{path}` | Owner or active admin (`providers:read`/`providers:verify`) via signed/streamed endpoint (60–120s TTL) |
| 5 | `payment-receipts` | **Private** | **5 MB** (verified `026`) | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` | `private_vault` / `payment-receipts/{path}` | Magic-bytes verified; request participants or admin (`payments:read`/`requests:read`) via signed/streamed endpoint |
| 6 | `request-deliveries` | **Private** | 10 MB/file (25 MB total, max 5 files) | `jpeg`, `png`, `webp`, `pdf`, `zip`, `txt`, `docx`, `xlsx`, `pptx` | `private_vault` / `request-deliveries/{path}` | Magic-bytes + OOXML `[Content_Types].xml` + anti-polyglot + SHA-256; request participants or permitted admin via signed/streamed endpoint |
| 7 | `provider-identity-documents` | **Private (Strictest)** | 5 MB | `image/jpeg`, `image/png`, `image/webp` | `private_vault` / `provider-identity-documents/{path}` | EXIF-stripped on upload; **ZERO direct/presigned browser URLs**; admin (`identity:review` explicit opt-in) streams via audited endpoint writing `document_previewed` log first + `CSP: default-src 'none'; sandbox`; retention purge deletes bytes & sets `purged_at` |
| 8 | `dispute-evidence` | **Private** | 10 MB | `image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/plain` | `private_vault` / `dispute-evidence/{path}` | Anti-polyglot & strict UTF-8 verified; dispute participants or admin (`disputes:read`) via signed/streamed endpoint; subject to evidence preservation hold |

---

## 6. Authorization, RLS & Admin RBAC Parity Mapping

| Security Rule (Supabase RLS / SQL) | Laravel Enforcement Layer | Mandatory Invariant |
|---|---|---|
| Active non-suspended account (`is_account_active`) | Global `EnsureAccountActive` middleware on all authenticated API routes | Missing profile, `is_active = false`, or `account_status = 'suspended'` → HTTP `403 ACCOUNT_DEACTIVATED` + token revocation (Fail-Closed) |
| User self-ownership (`profiles`, `provider_favorites`, `notifications`) | `ProfilePolicy`, `FavoritePolicy`, `NotificationPolicy` + server-resolved `$request->user()->id` | Never trust client-supplied `user_id`; `provider_favorites` and `request_messages` have **zero** admin access |
| Provider readiness gate (8 mandatory requirements) | `ProviderReadinessService` + `EnsureProviderReady` check on `services` create/publish & Provider AI | `active_account`, `personal_info`, `professional_info`, `specialization_category`, `identity_verification`, `provider_terms`, `payment_method`, `no_active_restriction` |
| Request participant isolation (`service_requests`, `payment_receipts`, `request_deliveries`, `request_messages`, `request_disputes`) | `ServiceRequestPolicy` + `OrderChatPolicy` + `Broadcast::channel('order-chat.{requestId}')` | Only `customer_id` or `provider.user_id` may mutate/chat; provider cannot self-complete; customer cannot self-book; admin has read-only payment oversight & zero chat access |
| Admin RBAC Hierarchy (`admin_roles` + `profiles.role`) | `AdminRbacService` + `RequireAdminPermission` middleware | Ranks: `super_admin` (3) > `admin` (2) > `support_admin` (1). **Deactivated explicit `admin_roles` row NEVER falls back to `profiles.role = 'admin'`.** `roles:manage` = super-admin only. Sensitive opt-in domains (`identity:review`, `disputes:*`, `reports:*`, `trust:*`) NEVER implied by generic `admin` or `*`/`all`. Last-super-admin & self-suspension blocked. |
| Storage bucket write/delete guards (28 policies) | Dedicated Laravel Upload/Delete Controllers + Magic-Bytes/EXIF/Path-Traversal validators | All private deletes of committed KYC/receipt/evidence files blocked from user APIs; uncommitted cleanup restricted to upload owner |
