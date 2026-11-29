# Deployment Guide — Dalilak (Vercel + Supabase)

This guide takes a clean checkout to a verified production deployment.
**Nothing in this repository deploys automatically.** Deployment (pushing to a
Vercel-linked branch, running `vercel --prod`, or running migrations against a
production database) must only be done with explicit authorization from the
project owner.

Related documents: [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) ·
[EMAIL_OTP_AND_SMTP_SETUP.md](./EMAIL_OTP_AND_SMTP_SETUP.md) ·
[PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) · [TESTING.md](./TESTING.md) ·
[DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) · [AUTHENTICATION.md](./AUTHENTICATION.md)

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js ≥ 20 (verified on 24.x) | Next.js `15.5.29` |
| npm | `package-lock.json` is the source of truth; use `npm ci` in CI |
| Supabase project | Cloud project (production) — separate project for staging/preview |
| Vercel account + project | Framework preset: **Next.js** |
| Transactional Email Provider | Custom SMTP (e.g., Resend SMTP, Brevo, Postmark, or Gmail App Password for initial staging) or Resend API |
| Domain (optional, recommended) | Needs DNS access |
| Supabase CLI (optional) | Supported cleanly via `supabase db push` (all migrations use 14-digit timestamps) |

## 2. Supabase Setup

### 2.1 Create the Project
1. Supabase Dashboard → **New project**. Choose the region closest to your users.
2. Save the database password in a password manager.
3. Copy **Project URL**, **anon** key, and **service_role** key from **Project Settings → API**
   (see [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md)).

### 2.2 Authentication Settings (Authentication → …)
| Setting | Value |
|---|---|
| **URL Configuration → Site URL** | `https://<your-production-domain>` |
| **Redirect URLs** | `https://<your-production-domain>/ar/auth/callback`, `https://<your-production-domain>/en/auth/callback`, `https://<your-production-domain>/**` |
| Preview/staging (separate project) | Add the staging origin the same way; add `https://*-<team>.vercel.app/**` only on the **staging** project |
| **Providers → Email** | Enabled with **Confirm email = ON** (Dalilak handles 4-digit OTP signup & recovery verification server-side via `email_otp_challenges`) |
| **Password policy** | Minimum 8 characters (the app also enforces letters + numbers) |
| **Custom SMTP** | Recommended in Supabase Dashboard as well as application env vars (see [EMAIL_OTP_AND_SMTP_SETUP.md](./EMAIL_OTP_AND_SMTP_SETUP.md)) |
| **Rate limits** | Review sign-in / sign-up / email limits for expected traffic |

### 2.3 Apply Database Migrations

All **27 migrations** in `supabase/migrations/` use strictly ascending 14-digit timestamps and are written to be idempotent (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`). They can be applied cleanly in lexical order via **Supabase CLI (`supabase db push`)**, **`psql`**, or the **Supabase SQL Editor**:

| # | Migration File | Summary |
|---|---|---|
| 1 | `20261110000001_foundation_extensions_and_types.sql` | Extensions (`pgcrypto`, `pg_trgm`) and core domain ENUMs |
| 2 | `20261110000002_foundation_locations_and_catalog.sql` | `locations`, `categories`, `subcategories` |
| 3 | `20261110000003_foundation_profiles_and_providers.sql` | `profiles`, `provider_profiles`, `public_profiles` view, auth signup trigger |
| 4 | `20261110000004_foundation_services.sql` | `services` table, composite category/subcategory FK, pricing checks |
| 5 | `20261110000005_foundation_rls_and_security.sql` | Core RLS policies, role helper functions, privilege-escalation triggers |
| 6 | `20261110000006_user_profile_management_and_storage.sql` | Extended profile fields (`bio`, `city`, `area`, contact visibility) & `avatars` bucket |
| 7 | `20261110000007_provider_profile_management.sql` | `qualifications`, `public_qualifications` view, `provider-documents` private bucket |
| 8 | `20261110000008_categories_and_specializations.sql` | 5 official main categories & 21 subcategories seed + icon metadata |
| 9 | `20261110000009_services_management.sql` | Service publication workflow (`draft`/`published`/`inactive`) & `service-images` bucket |
| 10 | `20261110000010_core_search_foundation.sql` | Trigram (`pg_trgm`) & GIN search indexes for services and providers |
| 11 | `20261110000016_create_portfolio_items.sql` | `portfolio_items` table, RLS, and `portfolio` bucket |
| 12 | `20261110000017_create_reviews.sql` | `reviews` table and completed-request verification rules |
| 13 | `20261110000018_create_service_requests.sql` | `service_requests` table, self-booking guard, RLS |
| 14 | `20261110000019_request_status_history.sql` | `request_status_history` audit trail |
| 15 | `20261110000020_create_notifications.sql` | `notifications` table and recipient-scoped RLS |
| 16 | `20261110000024_admin_roles.sql` | `admin_roles`, `is_active_admin()`, `get_admin_platform_stats()` |
| 17 | `20261126000026_local_transfer_payments_and_receipts.sql` | `provider_payment_methods`, `payment_receipts`, `payment_receipt_audit_logs`, `payment-receipts` private bucket |
| 18 | `20261126000027_request_history_and_review_guards.sql` | Server-side triggers enforcing valid request state transitions and review eligibility |
| 19 | `20261127000028_email_otp_challenges.sql` | `email_otp_challenges` table (RLS locked to `service_role`) & `get_auth_user_for_otp` |
| 20 | `20261127000029_email_otp_recovery_purpose.sql` | Adds `'recovery'` purpose support to `email_otp_challenges` |
| 21 | `20261127000030_user_account_status.sql` | `profiles.account_status`, `suspended_*` columns, `admin_audit_logs`, `admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status` |
| 22 | `20261128000031_public_contact_and_request_counterpart_rpcs.sql` | Privacy-safe `get_public_provider_contact` & `get_request_counterpart_profile` RPCs |
| 23 | `20261128000032_security_hardening_otp_rls_views.sql` | Atomic `verify_or_increment_otp_attempt` RPC, `security_invoker` public views via `app_private`, tightened `qualifications` RLS |
| 24 | `20261128000033_indexed_marketplace_search.sql` | Indexed PostgreSQL `search_marketplace` RPC with pagination, rating aggregation, and ranking |
| 25 | `20261128000034_fail_closed_storage_and_session_revocation.sql` | Fail-Closed active-account Storage RLS across all buckets & `revoke_user_auth_sessions` RPC |
| 26 | `20261128000035_performance_fk_indexes_and_rls_initplan.sql` | Missing FK indexes (`qualifications.verified_by`, `services(subcategory_id, category_id)`) & `(select auth.uid())` RLS InitPlan optimizations |
| 27 | `20261129000036_request_auto_cancellation_policy.sql` | `platform_settings` (default `request_auto_cancel_days = 30`), `platform_setting_audit_logs`, system actor & reason columns on `request_status_history`, `request_auto_cancelled` notification type, and concurrency-safe `cancel_expired_pending_service_requests()` RPC |

**Deployment Rules**:
- Apply and verify on **staging first**, then take a fresh backup (Dashboard → Database → Backups) before running against production.
- With `psql`, always pass `-v ON_ERROR_STOP=1` and use the direct/session connection string (not the transaction pooler) for DDL.

### 2.4 Verify the Database After Migrating

```sql
-- 1. Every application table must have RLS enabled (expect 20 tables, all rowsecurity = true)
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

-- 2. Verify sanitized public views exist (expect public_profiles, public_qualifications)
select viewname from pg_views where schemaname = 'public' order by viewname;

-- 3. Verify all 5 storage buckets and visibility flags
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;
```

Expected **20 RLS-enabled tables**:
`admin_audit_logs`, `admin_roles`, `categories`, `email_otp_challenges`, `locations`, `notifications`, `payment_receipt_audit_logs`, `payment_receipts`, `platform_setting_audit_logs`, `platform_settings`, `portfolio_items`, `profiles`, `provider_payment_methods`, `provider_profiles`, `qualifications`, `request_status_history`, `reviews`, `service_requests`, `services`, `subcategories`.

### 2.5 Storage Buckets (5 Buckets)

Created automatically by migrations. All write (`INSERT`/`UPDATE`/`DELETE`) policies enforce `public.is_account_active((select auth.uid()))` so suspended users cannot mutate files:

| Bucket | Public Read | Size Limit | Allowed MIME Types | Access & Ownership Rule |
|---|---|---|---|---|
| `avatars` | Yes | 2 MB | `jpeg`, `png`, `webp` | Active authenticated user, own folder (`<auth.uid()>/…`) |
| `service-images` | Yes | 5 MB | `jpeg`, `png`, `webp` | Active authenticated user, own folder; delete: owner or admin |
| `portfolio` | Yes | 5 MB | `jpeg`, `png`, `webp` | Active authenticated user, own folder; delete: owner or admin |
| `provider-documents` | **No (private)** | 5 MB | `pdf`, `jpeg`, `png`, `webp` | Owner folder only; read: owner or moderator/admin |
| `payment-receipts` | **No (private)** | 10 MB | `jpeg`, `png`, `webp`, `pdf` | Scoped to request participants (`customer` / `provider`) and admins; served via signed URLs |

### 2.6 Create the First Administrator

Admin access is granted strictly in the database, never via public sign-up:
1. Register the account normally through the site (or Dashboard → Authentication → Add user).
2. In the SQL Editor, promote the account:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'admin@dalilak.example');
   ```
   (An active row in `public.admin_roles` is also accepted by `is_active_admin()`.)
3. `trg_protect_profile_privileged_columns` allows SQL Editor execution (where `auth.uid()` is null) while blocking any non-admin client from escalating its own `role` or `is_active`.

## 3. Production Build & Local Verification

```bash
npm ci
npm run verify   # runs: npm run typecheck && npm run lint && npm run build
npm run start    # serves the production build (default port 3000)
```

`NEXT_PUBLIC_*` values are embedded at build time, so set all environment variables **before** running `npm run build`.

## 4. Vercel Deployment

> Perform only with explicit authorization from the project owner.

1. **Import** the Git repository in Vercel → *Add New → Project* (Framework preset: **Next.js**, Node.js `>= 20`, Install: `npm ci`, Build: `npm run build`).
2. Configure **Environment Variables** for *Production* (and separate staging values for *Preview*):
   - **Required Public**: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - **Required Server-Only**: `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET` (`openssl rand -hex 32`)
   - **Required Server-Only (Before Enabling Auto-Cancellation Cron)**: `CRON_SECRET` (`openssl rand -hex 32`)
   - **Required Email Delivery (Server-Only)**: Either `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME` **or** `RESEND_API_KEY`, `RESEND_FROM_EMAIL`
   - Do **not** add any `E2E_*` or `PLAYWRIGHT_*` variables to Vercel.
3. Deploy and verify against the deployment URL before promoting the custom domain.
4. Security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`) and `images.remotePatterns` are configured in `next.config.ts`.

### 4.1 Opt-In Scheduled Job: Automatic Cancellation of Unaccepted Requests (T-066)

> **Not enabled automatically.** Enable production scheduling only after migration `20261129000036_request_auto_cancellation_policy.sql` is applied, the waiting period is verified in `/admin/settings` (default `30` days), and explicit owner approval is given.

Choose **one** server-side scheduling mechanism:

- **Option A — Vercel Cron (recommended for Vercel deployments):**
  1. Set `CRON_SECRET` (`openssl rand -hex 32`) in Vercel Production Environment Variables.
  2. Add a root `vercel.json` (only when approved to activate scheduling):
     ```json
     {
       "crons": [
         {
           "path": "/api/cron/cancel-expired-requests",
           "schedule": "0 2 * * *"
         }
       ]
     }
     ```
  3. Vercel automatically sends `Authorization: Bearer <CRON_SECRET>` on each scheduled `GET` request.

- **Option B — Supabase `pg_cron` (database-native scheduler):**
  1. Enable the `pg_cron` extension in Supabase Dashboard → Database → Extensions.
  2. Schedule daily execution in the SQL Editor (runs directly as database job without HTTP roundtrip):
     ```sql
     SELECT cron.schedule(
       'dalilak-cancel-expired-pending-requests',
       '0 2 * * *',
       $$SELECT public.cancel_expired_pending_service_requests(200);$$
     );
     ```

Both options invoke the same concurrency-safe, idempotent database function (`FOR UPDATE SKIP LOCKED`), so overlapping or repeated runs never produce duplicate transitions or duplicate notifications.

## 5. Domain Configuration

1. Vercel → Project → **Settings → Domains → Add** your domain (`your-domain.example` and `www.your-domain.example`).
2. Add the DNS records displayed by Vercel and choose one canonical host.
3. Update **both** dependent settings after DNS propagation:
   - Vercel `NEXT_PUBLIC_SITE_URL` → final `https://` origin, then **redeploy**.
   - Supabase **Site URL** and **Redirect URLs** (§2.2) → final `https://` origin.
4. Locale routing: `/` redirects to `/ar`; `/en` serves English automatically.

## 6. Post-Deployment Verification

**Automated (read-only, safe against production):**
```bash
PLAYWRIGHT_BASE_URL=https://<deployment-url> npx playwright test \
  tests/e2e/security.spec.ts tests/e2e/accessibility-responsive.spec.ts \
  tests/e2e/auth.spec.ts tests/e2e/admin-access.spec.ts \
  tests/e2e/provider-discovery.spec.ts tests/e2e/service-details.spec.ts
```
Never set `E2E_ALLOW_WRITES=1` against production.

**Manual Smoke Checks:**
1. `/ar` and `/en` load cleanly with RTL/LTR parity, Skip-to-Content link, and Cairo font.
2. Register a new account → 4-digit OTP email arrives → entering code creates a verified session.
3. Forgot-password flow → 4-digit OTP email arrives → password reset succeeds.
4. Search filters (`q`, `category`, `city`, `area`, `deliveryType=both`, `minRating`, `sort=newest`, pagination) return indexed results.
5. `/en/admin` as a guest redirects to login; as a standard user redirects to `/en/customer/dashboard?error=admin_access_denied`.
6. Admin can inspect `/admin/dashboard`, `/admin/users`, and `/admin/categories`; suspending a test user immediately revokes their session and redirects them with `?error=account_deactivated`.
7. Private buckets (`provider-documents` and `payment-receipts`) reject unauthenticated direct URL access.
8. Browser DevTools → Sources/Network: zero `service_role` or `OTP_HASH_SECRET` strings present.

## 7. Rollback

- **Application**: Vercel → Deployments → previous verified deployment → *Promote to Production* (instant).
- **Database**: Restore from the pre-migration backup (Supabase → Database → Backups) or apply a forward corrective migration.
- **Secrets**: Rotate compromised keys first (see [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md)), update Vercel, and redeploy.
