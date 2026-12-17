# Dalilak — Laravel Migration Master Architecture & Registry

> **Work Package:** WP01 (Discovery, Architecture, Migration Registry & Safety Baseline)  
> **Date:** 2026-12-12  
> **Baseline Git Branch / Commit:** `main` @ `b023525` (`fix(ai): bound customer chat prompts and switch default model to nvidia/nemotron-3.5-lightning:free`)  
> **Dedicated Migration Branch:** `migration/laravel-backend` (local only; production deployment untouched)  
> **Production Status:** Operational & unchanged (Vercel `fra1` + Supabase Cloud)

---

## 1. Migration Objective & Non-Negotiable Constraints

Replace every production dependency on Supabase (PostgreSQL hosting, Auth, PostgREST, RLS-dependent browser/server SDKs, Storage, Realtime) with an independently hosted **Laravel 13 Modular Monolith** while strictly preserving:

1. **Next.js Frontend Parity:** Keep the existing Next.js `15.5.29` App Router frontend, all 67 pages, 9 layouts, 57 special route files, UI/UX, Petrol & Silver branding, Light/Dark themes, responsive desktop/mobile behavior, RTL (`ar`) / LTR (`en`), all **5,759** translation keys across 45 namespaces (`messages/ar.json`, `messages/en.json`), Cairo typography, Motion/GSAP/Lenis animations, and homepage content.
2. **Single-Account Dual-Role Model:** Preserve 1:1 `users.id` ↔ `profiles.id` UUIDs and optional `provider_profiles` so every user acts as a customer and optionally as a provider under one identity.
3. **Zero Silent Feature Loss:** Every discovered feature, business rule, edge state, and security invariant in `FEATURE_PARITY.csv` must achieve verified parity. No mocks, silent removals, or weakened security checks.
4. **Data & Credential Continuity:** Preserve existing UUIDs, relationships, bcrypt password hashes (zero forced password resets), verification records, transaction/dispute/trust audit histories, and public/private files.
5. **External AI Continuity:** Preserve the OpenRouter OpenAI-compatible AI integration (`nvidia/nemotron-3.5-lightning:free` default, capability downgrade, budget caps, rate limits, prompt-injection guards, NDJSON streaming, 7 read-only customer tools, 5 provider writing tools, recommendation re-ranking, and disabled-by-default KYC Vision AI privacy gates).
6. **No Microservices / No Unnecessary Dependencies:** Single deployable Laravel modular monolith (`backend/`) with clean module boundaries, PostgreSQL, Redis, Reverb, and S3-compatible/local private-public storage.

---

## 2. Immutable Baseline & Documentation Reconciliation

### 2.1 Verified Repository Metrics (`b023525`)

| Asset Category | Verified Count | Source of Truth |
|---|---|---|
| `src/` source files | 659 | Automated repository scan (`src/`) |
| Next.js App Router pages / layouts / special files | 67 / 9 / 57 | `src/app/` |
| Next.js API Route Handlers | 18 | `src/app/api/**` + `src/app/[locale]/(auth)/auth/callback/route.ts` |
| Server Action files / exported functions | 39 / 188 | `"use server"` modules under `src/features/` |
| Supabase-touching `src/` files | 141 | `@supabase/*`, `.from()`, `.rpc()`, `.storage`, `.auth`, Realtime |
| Browser (`"use client"`) Supabase active callers | 5 | 4 nav components (`signOut` only) + 1 Realtime (`order-chat-panel.tsx`) |
| `createSupabaseAdminClient` (service-role) callers | 10 (+1 factory) | Auth/OTP, admin session revoke, identity preview/screening, AI logs, notifications, crons |
| SQL Migrations | 54 | `supabase/migrations/20261110000001` – `20261205000063` |
| PostgreSQL objects (`public` tables / views / enums / sequences) | 41 / 2 / 9 / 3 | Parsed from all 54 migrations |
| PostgreSQL functions / triggers / active RLS policies / indexes | 205 (182 `SECURITY DEFINER`) / 76 / 141 / 214 | Parsed from all 54 migrations (+ 21 `app_private.*` helpers) |
| RPCs called from `src/` | 99 | 100% matched against SQL migrations |
| Storage buckets (public / private) | 8 (3 public / 5 private) | 28 active `storage.objects` policies |
| Realtime publication tables | 2 | `request_messages`, `request_chat_read_states` |
| Scheduled jobs (`vercel.json` crons / `pg_cron`) | 4 / 0 | Daily crons (`03:00`, `04:00`, `06:00`, `07:00` UTC) |
| Unit test files / executed assertions | 44 / 477 pass (0 fail, 4.92s) | `npm run test:unit` (Node 24 native runner) |
| E2E Playwright spec files | 28 | `tests/e2e/*.spec.ts` |
| i18n namespaces / leaf keys | 45 / 5,759 (0 parity diff) | `messages/ar.json` ↔ `messages/en.json` |
| Local baseline checks (`typecheck` / `lint`) | PASS (11.1s) / PASS (29.8s) | Executed on `migration/laravel-backend` @ `b023525` |

### 2.2 Documentation vs. Actual Source Code Reconciliation

| Legacy Document | Stale Claim | Actual Verified Code (`b023525`) |
|---|---|---|
| `docs/DATABASE_SCHEMA.md`, `docs/ERD.md` | 26 migrations, 18 tables, 5 buckets | 54 migrations, 41 `public` tables, 2 views, 8 buckets |
| `docs/DEPLOYMENT.md` | 27 migrations, 20 tables, 5 buckets, `payment-receipts` 10 MB, no `vercel.json` crons | 54 migrations, 41 tables, 8 buckets, `payment-receipts` **5 MB** (`5242880` bytes in `026`), 4 daily crons in `vercel.json` + `fra1` region |
| `docs/PRODUCTION_CHECKLIST.md` | 28 migrations, 20 tables, 23 unit tests, 5 `service_role` callers | 54 migrations, 41 tables, 477 unit assertions in 44 files, 10 `service_role` caller files |
| `docs/DALILAK_MASTER.md` | Default AI model `openai/gpt-4o-mini`, 43 unit test files, 5,743 i18n keys | Default AI model **`nvidia/nemotron-3.5-lightning:free`** (`src/lib/env.ts:278`), `DEFAULT_AI_MAX_RETRIES=2`, 44 unit test files (incl. `ux10`), 5,759 i18n keys |
| `supabase/config.toml` | `otp_length = 6`, `otp_expiry = 600` (GoTrue defaults) | App enforces custom 4-digit HMAC-SHA256 OTP (`OTP_LENGTH=4`, 5 min expiry, 5 max attempts, 60s cooldown, 5/hr ceiling) |

### 2.3 Explicitly Unverified Production Facts & Current Blockers

| Item | Status | Reason / Required Action |
|---|---|---|
| Live Supabase production schema drift, row counts, active extensions, and `pg_policies` | **UNVERIFIED** | `supabase` CLI, `psql`, `pg_dump` not installed; `supabase_mcp` plugin not signed in; `.env.local` points to Supabase Cloud REST only (no `DATABASE_URL` / DB password). |
| Encrypted PostgreSQL + Storage backup & isolated restore test | **BLOCKED (ACCESS & LOCAL RUNTIME)** | Missing direct Postgres connection string / Management API token, `pg_dump`, `openssl`/`age`, and Docker Desktop Linux engine is currently stopped. |
| Production Vercel env var values & custom domain topology | **UNVERIFIED** | `vercel` CLI not installed; `vercel-plugin_vercel` MCP not signed in. |
| Sentry production alert/release config | **UNVERIFIED** | `sentry_sentry` MCP not signed in. |
| Local PHP runtime for WP02 | **PREREQUISITE** | Only XAMPP `PHP 8.0.30` (EOL) exists locally; WP02 requires starting Docker Desktop (`php:8.4-fpm-alpine` + `postgres:17-alpine` + `redis:7.4-alpine`) or installing native PHP 8.4 + Composer 2.8+. |

---

## 3. Pinned Software Versions (Verified Support Lifecycle as of Dec 2026)

| Layer | Component | Pinned Target Version | Support / Rationale |
|---|---|---|---|
| Frontend Runtime | Node.js / npm | `24.x` (local `24.16.0`) | Matches `.github/workflows/ci.yml` |
| Frontend Framework | Next.js / React / `next-intl` | `15.5.29` / `19.1.0` / `^4.14.9` | Preserved unchanged from `package.json` |
| Frontend Realtime (WP06) | `laravel-echo` / `pusher-js` | `^2.0` / `^8.4` | Replaces Supabase Realtime in `order-chat-panel.tsx` |
| Backend Language | PHP | `8.4` (`php:8.4-fpm-alpine`, `composer.json` `^8.4`) | Security support through Dec 31, 2028; Laravel 13 native |
| Backend Package Manager | Composer | `2.8+` | Deterministic `composer.lock` committed |
| Backend Framework | `laravel/framework` | `^13.0` | Active bug fixes Q3 2027, security fixes Mar 17, 2028 (Laravel 12 reaches EOL Feb 2027) |
| Backend Auth | `laravel/sanctum` | `^4.3` | Laravel 13 compatible; opaque hashed DB tokens for BFF session + scoped recovery tokens |
| Backend Realtime | `laravel/reverb` | `^1.6` | Laravel 13 first-party WebSocket server for ephemeral order chat |
| Database | PostgreSQL | `17` (`postgres:17-alpine`) | Supported through Nov 8, 2029; extensions `pgcrypto`, `pg_trgm`; clean upgrade from Supabase PG 15 |
| Cache / Queue / Rate Limit | Redis (or Valkey) | `7.4` (`redis:7.4-alpine`) | Atomic Lua rate limits, queues, cache tags, Reverb scaling |
| Object Storage Adapter | `league/flysystem-aws-s3-v3` | `^3.0` | Local disk in dev/VPS; S3/R2/MinIO in production with strict public/private disk separation |
| Image Sanitization | `intervention/image` | `^3.11` (`gd` / `imagick`) | Server-side EXIF stripping & re-encoding for KYC/receipt uploads |
| Error Monitoring | `sentry/sentry-laravel` | `^4.13` | Parity with privacy-scrubbed `@sentry/nextjs` |
| Backend Testing | `phpunit/phpunit` (via Laravel 13) / `pestphp/pest` | `^11.5` / `^3.8` | Feature, security, policy, concurrency & migration tests |

---

## 4. Target Architecture Decisions

### 4.1 Laravel Modular Monolith Layout (`backend/`)

All backend code lives in `backend/` inside this repository (monorepo with existing Next.js app at repo root) organized by domain modules under `backend/app/Modules/<Module>/` (`Controllers`, `Requests`, `Actions`, `Services`, `Policies`, `Models`, `Resources`, `Events`, `Jobs`, `DTOs`), sharing `backend/app/Shared/` (`Http`, `Security`, `Storage`, `Pagination`, `Exceptions`):

| Module | Owned Responsibilities | Target WP |
|---|---|---|
| `System` | Health checks (`/health/live`, `/health/ready`), authoritative UTC `/time`, correlation IDs, Sentry scrubbing, Redis rate limiter | WP02 |
| `Auth` | Registration, login, logout, Sanctum BFF tokens, 4-digit HMAC OTP (`email_otp_challenges`), password recovery/change, SMTP+Resend mailers, instant session revocation, signed callback | WP03 |
| `Users` | Unified `profiles`, avatar upload/removal (`avatars`), account status checks | WP03 |
| `Catalog` | `locations`, `categories`, `subcategories`, homepage aggregates, public operations policy, cache tag invalidation | WP04 |
| `Providers` | `provider_profiles`, onboarding draft/publish, 8-requirement Readiness Engine, provider terms, `qualifications` + private `provider-documents` | WP04 |
| `Services` | `services` CRUD & publication gating, `service-images` disk | WP04 |
| `Portfolio` | `portfolio_items` CRUD, `portfolio` disk | WP04 |
| `Favorites` | `provider_favorites` CRUD | WP04 |
| `Search` | Indexed `pg_trgm` `search_marketplace`, quick-search API | WP04 |
| `IdentityVerification` | KYC submissions, `provider-identity-documents` private disk, EXIF strip, async screening jobs, privacy-gated Vision AI, audited byte streaming, retention purge | WP05 |
| `Payments` | `provider_payment_methods`, financial agreements, `payment_receipts` (`payment-receipts` private disk), advisory-lock dedup, atomic payment gates, immutable receipt audit logs | WP05 |
| `Requests` | `service_requests` 8-state machine, advisory-lock duplicate active request guard, `request_status_history`, counterpart profile projection, customer/provider dashboards | WP06 |
| `Delivery` | `request_deliveries`, `request_delivery_files` (`request-deliveries` private disk, magic bytes + OOXML + polyglot checks, HTTPS external URLs), revisions, customer-exclusive completion | WP06 |
| `Deadlines` | Stage countdowns, `request_deadline_extensions`, `request_deadline_reminders`, dispute timer freeze | WP06 / WP07 |
| `Chat` | Ephemeral `request_messages` (max 2000 chars, 500/order, participant-only, zero admin access), `request_chat_read_states`, Reverb private channel `private-order-chat.{requestId}`, terminal-state purge | WP06 |
| `Reviews` | Completed-request verified `reviews` CRUD + provider summaries | WP06 |
| `Notifications` | Recipient-scoped bilingual `notifications` + unread counts + mark read | WP06 |
| `Disputes` | `request_disputes` (`DSP-YYYY-NNNNNN`), `dispute_case_entries`, `dispute_case_evidence` (`dispute-evidence` private disk), evidence hold, appeals | WP07 |
| `SafetyReports` | `safety_reports` (`RPT-YYYY-NNNNNN`), `safety_report_events` | WP07 |
| `Trust` | `trust_violation_ledger` (`TVL-YYYY-NNNNNN`, append-only + reversals), `user_trust_restrictions` (6 tiers), transaction success rate engine (min sample 10, same-day dedup), Trust Center & appeals | WP07 |
| `Scheduler` | Laravel Scheduler (`routes/console.php`) & queued jobs replacing all 4 Vercel Crons | WP07 |
| `Admin` | 15 Admin Console domains, hierarchical RBAC (`super_admin` > `admin` > `support_admin`, fail-closed deactivated rows, sensitive opt-in gates), immutable audit/activity/setting logs, CSV exports, announcements, platform settings | WP08 |
| `AI` | OpenRouter client (`nvidia/nemotron-3.5-lightning:free`), capability downgrade, budget caps (`ai_usage_logs`), prompt-injection isolation, Customer AI NDJSON streaming (7 read-only tools), 5 Provider AI endpoints, Recommendation re-ranking | WP08 |

### 4.2 Same-Origin Next.js BFF, Authentication, Session & CSRF Architecture

1. **Zero Direct Browser-to-Laravel Privileged Credentials:**
   - All Server Components, Server Actions, and Next.js `/api/*` routes call Laravel via `src/lib/backend/client.ts` over HTTPS (`LARAVEL_API_INTERNAL_URL`, optional internal service header `X-Internal-Client` / mTLS / private network).
   - Browser JavaScript NEVER receives a Sanctum bearer token or privileged key.
2. **Cookie & Session Lifecycle:**
   - Upon login, OTP verification, or auth callback, Laravel issues a Sanctum opaque random token (`personal_access_tokens`, SHA-256 hashed at rest, idle TTL 7d / absolute TTL 30d; recovery tokens scoped strictly to `['auth:reset-password']` with 15-min TTL).
   - Next.js BFF stores the opaque token inside a first-party `HttpOnly; Secure; SameSite=Lax; Path=/` cookie (`dalilak_session`, AES-256-GCM sealed with server-only `BFF_SESSION_COOKIE_SECRET`).
   - Next.js `src/middleware.ts` checks cookie presence (zero network calls for anonymous guests on public routes); when present, validates via `GET /api/v1/auth/session` (returning active user, profile status, and admin role summary in one round-trip).
   - **Fail-Closed Suspension & Instant Revocation:** Admin suspension deletes all `personal_access_tokens` for the user in PostgreSQL and broadcasts/clears active session cache; the very next middleware or API request returns `403 ACCOUNT_DEACTIVATED`, clears `dalilak_session`, and redirects to `/[locale]/login?error=account_deactivated`.
3. **CSRF & Origin Protection:**
   - Next.js Server Actions enforce built-in `Origin` ↔ `Host` verification.
   - All mutating Next.js `/api/*` BFF endpoints (including `/api/ai/*` and `/api/realtime/auth`) enforce `verifySameOriginJsonApiRequest()` (`Content-Type: application/json`, rejects `Sec-Fetch-Site: cross-site`, validates `Origin` against configured site origin).
   - Laravel API routes do not rely on browser cookies directly (they authenticate via server-forwarded `Authorization: Bearer` from BFF), neutralizing cross-site CSRF against Laravel even on cross-domain deployments.

### 4.3 Authorization Policies & Database-Level Integrity

- **Defense in Depth:** Supabase's 141 RLS policies translate into **three mandatory layers** in Laravel:
  1. **Middleware & Role Guards:** Active-account fail-closed middleware + Admin RBAC middleware (`hasAdminPermission` mirroring `admin-rbac.ts` and SQL `038`/`060`).
  2. **Laravel Policies & Domain Actions:** Resource-level ownership/participant/status checks on every read and write (e.g., `ServiceRequestPolicy`, `OrderChatPolicy`, `PaymentReceiptPolicy`, `DisputePolicy`, `IdentitySubmissionPolicy`).
  3. **Retained PostgreSQL Integrity Layer:** Keep critical DB `CHECK` constraints, composite FKs (`services(subcategory_id, category_id)`), unique indexes, sequences, immutability triggers on audit/ledger tables (`admin_audit_logs`, `admin_activity_logs`, `payment_receipt_audit_logs`, `provider_identity_audit_logs`, `platform_setting_audit_logs`, `trust_violation_ledger`), and `pg_advisory_xact_lock` guards for duplicate active requests (`062`), duplicate pending receipts (`063`), and atomic OTP verification (`032`).

### 4.4 Public vs. Private Storage Architecture

- **Public Disk (`public_media` — S3/R2 public bucket or Laravel public storage behind CDN):** `avatars` (2 MB), `service-images` (5 MB), `portfolio` (5 MB). Server-generated UUID object paths only; magic-bytes verified before write.
- **Private Disk (`private_vault` — non-public S3/R2 bucket or non-webroot private volume):** `provider-documents` (5 MB), `payment-receipts` (5 MB), `request-deliveries` (10 MB/file, 25 MB cumulative), `provider-identity-documents` (5 MB, EXIF stripped), `dispute-evidence` (10 MB).
- **Private Access Rules:**
  - `provider-identity-documents`: **NEVER** given direct public or presigned S3 URLs to browsers. Served exclusively via `GET /api/admin/identity/documents/{submissionId}/{documentId}` (Next.js BFF) → `GET /api/v1/admin/identity/submissions/{submissionId}/documents/{documentId}` (Laravel), which verifies `identity:review`, enforces rate limit, writes immutable `document_previewed` audit event BEFORE streaming raw bytes with `Cache-Control: no-store, private`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: same-origin`.
  - Other 4 private buckets (`provider-documents`, `payment-receipts`, `request-deliveries`, `dispute-evidence`): Served via Laravel short-lived signed download URLs (60–120s TTL) or BFF-streamed download routes verifying active account + participant/owner/permitted-admin authorization on every request.

### 4.5 Realtime Private-Channel Architecture (Laravel Reverb + Echo)

- Only ONE feature uses Realtime: Ephemeral Order Chat (`src/features/requests/chat/components/order-chat-panel.tsx`). Notifications remain server-streamed/action-fetched.
- **Channel:** `private-order-chat.{requestId}` (Pusher protocol over Laravel Reverb `wss://`).
- **Channel Auth Flow:** Browser Echo calls same-origin `POST /api/realtime/auth` (Next.js BFF) → BFF verifies same-origin + reads HttpOnly `dalilak_session` → forwards server-to-server to Laravel `POST /api/v1/broadcasting/auth` → Laravel `Broadcast::channel` verifies active user, order participant (`customer_id` or `provider.user_id`), and open order status (`pending|accepted|in_progress|delivered|revision_requested`). Admins are explicitly denied!
- **Events:** `OrderMessageSent`, `OrderChatReadUpdated`, `OrderChatClosed` (triggers immediate browser RAM wipe on terminal status transitions).
- **Reconnection Parity:** Preserve existing `online` / `visibilitychange` / reconnect resync via `GET /api/v1/requests/{id}/chat/messages`.

### 4.6 Queues, Scheduler, Caching, AI Controls & Observability

- **Queues (Redis):** Dedicated queues: `high` (OTP/transactional mail fallback, Reverb broadcasts), `default` (notifications, audit side-effects), `screening` (KYC local/gated external screening workers), `maintenance` (retention purge, CSV export if needed). Supervisor manages `php artisan queue:work` & `php artisan reverb:start`.
- **Scheduler (`routes/console.php`):** Replaces all 4 Vercel Crons (and unlocks hourly cadence cleanly without Vercel Pro limits!):
  - `requests:cancel-expired` (daily `03:00` UTC, `withoutOverlapping`)
  - `identity:process-screening` (every 15 min or daily `04:00` UTC + retention purge, `withoutOverlapping`)
  - `requests:process-deadlines` (hourly or daily `06:00` UTC, `withoutOverlapping`)
  - `trust:reconcile-enforcement` (hourly or daily `07:00` UTC, `withoutOverlapping`)
- **Caching & Invalidation:**
  - Laravel Redis caches public catalog/categories/locations/home aggregates (TTL 60–300s, tag-invalidated on mutations).
  - Next.js keeps `PUBLIC_CACHE_TAGS` (`public-catalog`, `public-categories`, `public-home`, `public-providers`, `public-services`, `public-portfolio`, `public-reviews`, `platform-operations-policy`) revalidated via Server Actions after Laravel writes succeed.
  - Strict invariant: NEVER cache user-specific, private contact, order, payment, chat, KYC, or admin data.
- **AI Controls:** All OpenRouter calls execute inside Laravel `AI` module using server-only `AI_API_KEY` / `IDENTITY_AI_API_KEY`; enforce Redis rate limits matching `AI_RATE_LIMIT_POLICIES`, daily USD spend checks against `ai_usage_logs`, prompt-injection filtering, strict system/user message isolation, secret redaction in logs/Sentry, and NDJSON streaming passthrough via Next.js `/api/ai/customer/chat`.
- **Deployment, Backups, Monitoring & Health:**
  - Health endpoints: `GET /api/v1/health/live` (process liveness) & `GET /api/v1/health/ready` (PostgreSQL + Redis + Storage writability check, no secrets exposed).
  - Backups: Daily encrypted `pg_dump --format=custom` + WAL archiving (PITR) + private storage sync to off-site encrypted bucket; monthly automated restore drill.
  - Monitoring: Sentry PHP + Next.js (PII scrubbed), structured JSON logs with `X-Request-Id`, queue depth / failed-job / Reverb connection alerts.

---

## 5. Work-Package Dependency Graph (WP01–WP10)

```mermaid
flowchart LR
  WP01["WP01: Discovery & Registry (Done)"] --> WP02["WP02: Laravel Core & PG Schema"]
  WP02 --> WP03["WP03: Auth, OTP, Users & BFF"]
  WP03 --> WP04["WP04: Catalog, Providers, Services & Search"]
  WP04 --> WP05["WP05: KYC Identity & Local Payments"]
  WP05 --> WP06["WP06: Requests, Delivery, Chat (Reverb) & Reviews"]
  WP06 --> WP07["WP07: Disputes, Safety, Trust & Scheduler"]
  WP07 --> WP08["WP08: Admin 15 Modules & OpenRouter AI"]
  WP08 --> WP09["WP09: Supabase Removal & Full Regression"]
  WP09 --> WP10["WP10: Data/File Migration, Rehearsal & Cutover"]
```

| WP | Scope Summary | Depends On | Supabase Files Migrated |
|---|---|---|---|
| **WP01** | Discovery, architecture, baseline, 8 migration registry docs | None | 0 (read-only audit) |
| **WP02** | Laravel 13 modular monolith scaffold, PG 17 schema (41 tables + `users`), Redis rate limit, health/time, BFF client | WP01 | 6 (`env`, `errors`, `types`, `/api/time`) |
| **WP03** | Auth, 4-digit OTP, SMTP/Resend, sessions/revocation, Users/Avatars, Middleware/Proxy, 4 client SignOut components | WP02 | 21 |
| **WP04** | Home, Categories, Locations, Providers, 8-req Readiness, Qualifications, Services, Portfolio, Favorites, `pg_trgm` Search, Public Cache | WP03 | 24 |
| **WP05** | Provider KYC, audited document streaming, screening worker/retention, Payment Methods, Agreements, Receipts, Atomic Payment Gates | WP04 | 9 |
| **WP06** | Requests lifecycle, Deliveries, Deadlines, Ephemeral Order Chat (Reverb/Echo), Reviews, Notifications, Dashboards | WP05 | 18 |
| **WP07** | Disputes, Safety Reports, Trust Engine & Progressive Restrictions, Laravel Queues & Scheduler (4 crons) | WP06 | 11 |
| **WP08** | Admin Console (15 sections), Granular RBAC, Audit Logs, Settings, Announcements, OpenRouter AI Ecosystem | WP07 | 48 |
| **WP09** | Remove `@supabase/*`, retire `src/lib/supabase/*`, update CSP/`next.config.ts`/scripts, full E2E/security/concurrency/perf regression | WP08 | 4 (+ package/config removal) |
| **WP10** | Encrypted backup & restore verification, PG + 8-bucket data migration tooling, staging dry-run, production cutover & rollback readiness | WP09 | 0 (ops & cutover) |

---

## 6. Mandatory Persistent Rules for WP02–WP10

Every agent or engineer executing WP02 through WP10 MUST follow these rules without exception:

1. **Read Registry First:** Read `docs/migration/MIGRATION_MASTER.md`, `docs/migration/PROGRESS.md`, your assigned `docs/migration/DEPENDENCY_MAP.json` entries, and relevant sections of `FEATURE_PARITY.csv`, `DATA_MAPPING.md`, `API_CONTRACT.yaml`, and `TEST_MATRIX.md` before writing code.
2. **Do Not Repeat Full Audit:** Never re-audit the entire repository from scratch; rely on the WP01 registry.
3. **Targeted Inspection Only:** Inspect additional files outside your assigned map only when a concrete dependency, changed baseline, or failing test requires it.
4. **Feature-ID Traceability:** Implement and verify every feature ID (`F-*`) assigned to your work package in `FEATURE_PARITY.csv`.
5. **Reuse Decisions & Code:** Reuse established architectural patterns, BFF client conventions, error envelopes, policies, and working code from prior work packages.
6. **Keep Registry Synchronized:** Update `API_CONTRACT.yaml`, `DATA_MAPPING.md`, `FEATURE_PARITY.csv`, `TEST_MATRIX.md`, and `PROGRESS.md` whenever concrete implementation reveals adjustments.
7. **Targeted Tests Per Stage:** Run targeted Laravel + Next.js tests after each WP; reserve full multi-suite regression (including full Playwright E2E and performance verification) for WP09.
8. **Scoped Remediation:** Fix discovered defects strictly within the assigned work-package scope; record cross-package issues in `PROGRESS.md`.
9. **Bounded Diagnostic Loops:** Use bounded diagnostic iterations (max 3 targeted attempts per root cause); never loop indefinitely.
10. **Zero Security/Test Weakening:** Never weaken authorization, validation, CSRF, storage isolation, or delete/skip security tests to obtain a passing run.
11. **Honest Evidence Only:** Never claim unexecuted tests, unverified migrations, or mocked checks succeeded; record exact commands, pass/fail counts, and gaps.
12. **Preserve Production System:** Keep the original Supabase + Vercel production deployment untouched and operational throughout WP02–WP09.
13. **Zero Destructive or Commercial Actions:** Never purchase services, disclose/commit secrets or PII/documents, or perform irreversible deletions.
14. **Local Git Checkpoint Per Stage:** Create a clean, descriptive local Git commit on `migration/laravel-backend` after each completed stage (never push to production branches without explicit owner authorization).
15. **Fail-Closed Blocking:** If a critical requirement, security invariant, or prerequisite fails, immediately mark the stage `BLOCKED` in `PROGRESS.md` and prevent dependent stages from proceeding on invalid assumptions.
