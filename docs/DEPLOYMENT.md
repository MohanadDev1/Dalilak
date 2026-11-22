# Deployment Guide — MASARIK (Vercel + Supabase)

This guide takes a clean checkout to a verified production deployment.
**Nothing in this repository deploys automatically.** Deployment (pushing to a
Vercel-linked branch, running `vercel --prod`, or running migrations against a
production database) must only be done with explicit authorization from the
project owner.

Related documents: [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) ·
[PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) · [TESTING.md](./TESTING.md) ·
[DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md) · [AUTHENTICATION.md](./AUTHENTICATION.md)

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js ≥ 20 (project verified with 24.x) | Next.js 15.5 |
| npm | `package-lock.json` is the source of truth; use `npm ci` in CI |
| Supabase project | Cloud project (production) — separate project for staging/preview |
| Vercel account + project | Framework preset: **Next.js** |
| Domain (optional but recommended) | Needs DNS access |
| Supabase CLI (optional) | Only if you apply migrations via CLI rather than the SQL editor |

## 2. Supabase setup

### 2.1 Create the project
1. Supabase Dashboard → **New project**. Choose the region closest to your users.
2. Save the database password in a password manager.
3. Copy **Project URL** and the **anon** key from **Project Settings → API**
   (see [ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md)).

### 2.2 Authentication settings (Authentication → …)
| Setting | Value |
|---|---|
| **URL Configuration → Site URL** | `https://<your-production-domain>` |
| **Redirect URLs** | `https://<your-production-domain>/ar/auth/callback`, `https://<your-production-domain>/en/auth/callback`, `https://<your-production-domain>/**` |
| Preview/staging (separate project) | Add the staging origin the same way; add `https://*-<team>.vercel.app/**` only on the **staging** project |
| **Providers → Email** | Enabled. Recommended: **Confirm email = ON** for production |
| **Password policy** | Minimum 8 characters (the app also enforces letters + numbers) |
| **SMTP** | Configure a custom SMTP provider before launch — the built-in Supabase mailer is rate-limited and not meant for production |
| **Rate limits** | Review sign-in / sign-up / email limits for expected traffic |

The auth callback route is `src/app/[locale]/(auth)/auth/callback/route.ts`; it
exchanges the PKCE `code` / OTP `token_hash` for a cookie-backed session.

### 2.3 Apply database migrations

All schema, RLS policies, triggers, RPCs and storage buckets are defined in
`supabase/migrations/`.

> ⚠️ **Read before running — migration ordering hazard.**
> Two files use a short numeric prefix instead of the 14-digit timestamp used by
> every other migration:
>
> - `024_admin_roles.sql` (byte-identical duplicate of `20261110000024_admin_roles.sql`)
> - `025_user_account_status.sql`
>
> Tooling that orders migrations lexically (e.g. `supabase db push`) will sort
> `024_…` and `025_…` **before** `20261110000001_…`, i.e. before the `profiles`
> table exists, and `025` will fail. **Do not rely on automatic ordering.** Apply
> the files in the explicit order below. See *Known issues* in
> [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) for the recommended
> permanent fix (renaming) and why it was not applied automatically.

**Required order (fresh database):**

| # | File |
|---|---|
| 1 | `20261110000001_foundation_extensions_and_types.sql` |
| 2 | `20261110000002_foundation_locations_and_catalog.sql` |
| 3 | `20261110000003_foundation_profiles_and_providers.sql` |
| 4 | `20261110000004_foundation_services.sql` |
| 5 | `20261110000005_foundation_rls_and_security.sql` |
| 6 | `20261110000006_user_profile_management_and_storage.sql` |
| 7 | `20261110000007_provider_profile_management.sql` |
| 8 | `20261110000008_categories_and_specializations.sql` |
| 9 | `20261110000009_services_management.sql` |
| 10 | `20261110000010_core_search_foundation.sql` |
| 11 | `20261110000016_create_portfolio_items.sql` |
| 12 | `20261110000017_create_reviews.sql` |
| 13 | `20261110000018_create_service_requests.sql` |
| 14 | `20261110000019_request_status_history.sql` |
| 15 | `20261110000020_create_notifications.sql` |
| 16 | `20261110000024_admin_roles.sql` *(skip `024_admin_roles.sql` — identical duplicate)* |
| 17 | `025_user_account_status.sql` |

(There are no files numbered 11–15; the gap in the sequence is not a missing file.)

**Option A — SQL editor (works on every project):** open each file in order in
**SQL Editor**, run it, and confirm *Success* before the next.

**Option B — `psql` against the Supabase connection string** (Dashboard →
Project Settings → Database → Connection string; use the direct/session
connection, not the transaction pooler, for DDL):
```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/20261110000001_foundation_extensions_and_types.sql
# …repeat for each file in the order above
```
`-v ON_ERROR_STOP=1` stops at the first failure so a later file never runs
against a half-applied schema.

**Option C — Supabase CLI `db push`:** only after the two short-prefix files
have been renamed to timestamped names (see Known issues), otherwise it applies
them out of order.

**Rules**
- Run against **staging first**, verify, then production.
- Take a backup (Dashboard → Database → Backups) immediately before production migrations.
- Migrations are written to be idempotent (`IF NOT EXISTS`, `DROP POLICY IF EXISTS`, `CREATE OR REPLACE`) but treat that as a safety net, not a rollback plan.
- `supabase/full_setup.sql` is currently **empty (0 lines)** and must not be used.

### 2.4 Verify the database after migrating
Run in the SQL editor:

```sql
-- 1. Every application table must have RLS enabled (expect rowsecurity = true for all rows)
select tablename, rowsecurity
from pg_tables
where schemaname = 'public'
order by tablename;

-- 2. Policies present per table
select tablename, count(*) as policies
from pg_policies
where schemaname = 'public'
group by tablename
order by tablename;

-- 3. Buckets and their visibility
select id, public, file_size_limit, allowed_mime_types
from storage.buckets
order by id;
```

Expected tables (all RLS-enabled by the migrations): `admin_audit_logs`,
`admin_roles`, `categories`, `locations`, `notifications`, `portfolio_items`,
`profiles`, `provider_profiles`, `qualifications`, `request_status_history`,
`reviews`, `service_requests`, `services`, `subcategories`.

### 2.5 Storage buckets

Created by migrations (no manual creation needed). Verify they match:

| Bucket | Public read | Size limit | MIME types | Write rule |
|---|---|---|---|---|
| `avatars` | Yes | 2 MB | jpeg, png, webp | Authenticated users, **own folder only** (`<auth.uid()>/…`) |
| `service-images` | Yes | 5 MB | jpeg, png, webp | Authenticated, own folder; delete: owner or admin |
| `portfolio` | Yes | 5 MB | jpeg, png, webp | Authenticated, own folder; delete: owner or admin |
| `provider-documents` | **No (private)** | 5 MB | pdf, jpeg, png, webp | Owner folder only; read: owner or moderator/admin |

`provider-documents` must stay **private**. If the Dashboard shows it as public,
re-run migration 7 (it forces `public = false`).

### 2.6 Create the first administrator
Admin access is granted by role, never by sign-up:
1. Register the account normally through the site (or Dashboard → Authentication → Add user).
2. In the SQL editor, promote it (replace the e-mail):
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'owner@example.com');
   ```
   (An active row in `public.admin_roles` is also accepted by the admin guard.)
3. The privileged-column trigger (`protect_profile_privileged_columns`) only
   blocks role changes when `auth.uid()` is non-null and the caller is not an
   active admin. The SQL editor has no `auth.uid()`, so this bootstrap statement
   is allowed; the same change made through the app by a normal user is rejected.

### 2.7 Seed data
The marketplace never fabricates categories, providers or reviews. The catalog
(`categories`, `subcategories`, `locations`) is managed by administrators at
`/<locale>/admin/categories`. A fresh deployment starts with an empty catalog
unless your migrations seed it; create the initial categories after the first
admin sign-in.

## 3. Production build

```bash
npm ci
npm run typecheck
npm run lint
npm run build      # next build
npm run start      # next start (serves the production build, default port 3000)
```
Shortcut: `npm run verify` runs typecheck → lint → build.

`NEXT_PUBLIC_*` values are embedded at build time, so the environment must be
set **before** `npm run build`.

## 4. Vercel deployment

> Perform only with explicit authorization.

1. **Import** the Git repository in Vercel → *Add New → Project*.
2. Framework preset **Next.js** (auto-detected). Build command `npm run build`, install command `npm ci`, output directory default. Node.js version 20.x or later.
3. **Environment Variables** — add for *Production* (and separate values for *Preview*):
   - `NEXT_PUBLIC_SITE_URL` = `https://<your-production-domain>`
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` only if you intend to use it (currently unused by application code).
   - Do **not** add any `E2E_*` / `PLAYWRIGHT_*` variables.
4. Deploy. Wait for the build to finish; open the deployment URL.
5. Run the **post-deployment verification** (section 6) against the deployment URL before attaching the production domain.
6. Promote/assign the production domain (section 5).

CLI alternative: `npx vercel link`, `npx vercel env pull`, `npx vercel --prod`.

Security headers (`X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`) are set in
`next.config.ts` and apply on Vercel automatically.

## 5. Domain configuration

1. Vercel → Project → **Settings → Domains → Add** `your-domain.example` (and `www.your-domain.example`).
2. At your DNS provider, create the records Vercel shows:
   - Apex (`@`): `A` → `76.76.21.21` (confirm the current value in the Vercel UI)
   - `www`: `CNAME` → `cname.vercel-dns.com`
3. Choose one canonical host (apex or `www`) and redirect the other to it in Vercel.
4. Wait for the certificate to be issued (HTTPS is automatic).
5. **Update dependent settings** — these are the most commonly forgotten steps:
   - Vercel env `NEXT_PUBLIC_SITE_URL` → the final `https://` domain, then **redeploy**.
   - Supabase **Site URL** and **Redirect URLs** (section 2.2) → the final domain.
6. Locale routing: `/` redirects to the default locale (`/ar`); `/en` serves English. No per-locale domain setup is needed.

## 6. Post-deployment verification

Run through [PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md) §5. Quick form:

**Automated (read-only, safe on production):**
```bash
PLAYWRIGHT_BASE_URL=https://<deployment-url> npx playwright test \
  tests/e2e/security.spec.ts tests/e2e/accessibility-responsive.spec.ts \
  tests/e2e/auth.spec.ts tests/e2e/admin-access.spec.ts \
  tests/e2e/provider-discovery.spec.ts tests/e2e/service-details.spec.ts
```
(PowerShell: `$env:PLAYWRIGHT_BASE_URL="https://…"; npx playwright test …`.)
Do **not** set `E2E_ALLOW_WRITES=1` against production.

**Manual:**
1. `/ar` and `/en` load; language switch works; RTL/LTR correct.
2. Register a new account → confirmation e-mail arrives (check spam) → link signs you in.
3. Sign in/out; reset-password e-mail arrives and works.
4. `/en/admin` as a guest → redirected to login; as a non-admin → denied.
5. Admin can open `/en/admin/dashboard`, `/en/admin/users`, `/en/admin/categories`.
6. Upload an avatar → image renders; `provider-documents` object URL is **not** publicly readable.
7. Provider flow: create profile → publish → add service → upload portfolio item.
8. Customer flow: submit a request → provider accepts/starts/completes → customer sees notification → customer leaves a review.
9. Response headers on `/en` include the hardening headers (`curl -I https://<domain>/en`).
10. Browser dev-tools → Network/Sources: no `service_role` string or JWT with `"role":"service_role"`.

## 7. Rollback

- **App:** Vercel → Deployments → previous good deployment → *Promote to Production* (instant).
- **Database:** restore from the pre-migration backup (Supabase → Database → Backups) or apply a corrective migration. Schema changes are **not** automatically reversible.
- **Secrets:** if exposure is suspected, rotate keys first (see ENVIRONMENT_VARIABLES.md), then redeploy.
