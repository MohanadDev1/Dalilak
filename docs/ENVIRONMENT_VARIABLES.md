# Environment Variables — Dalilak

Reference for every environment variable Dalilak reads. The template lives in
[`.env.example`](../.env.example); real values go in `.env.local` (local) or in
**Vercel → Project → Settings → Environment Variables** (deployed). `.env*`
files are git-ignored except `.env.example`.

## 1. Public / Shared Application Variables

| Variable | Scope | Required | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Browser + server | Yes (defaults to `http://localhost:3000`) | Canonical site origin used for SEO metadata and auth email callback links. **Must equal the production origin in production.** No trailing slash (normalized automatically). |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser + server | Yes | Supabase project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + server | Yes | Supabase **anon/public** key. Safe to expose; all data access it grants is constrained by Row Level Security (RLS). |
| `NEXT_PUBLIC_SENTRY_DSN` | Browser + server | Optional (recommended in production) | Public Sentry DSN (`https://<key>@<host>/<project-id>`). Activates Dalilak's lazy, privacy-scrubbed client + server/edge error monitoring automatically. Dormant (zero overhead) when unset. |
| `NEXT_PUBLIC_APP_VERSION` | Browser + server | Optional (defaults to `0.1.0` / `VERCEL_GIT_COMMIT_SHA`) | Release identifier attached to structured frontend logs and Sentry issues. |

## 2. Server-Only Variables (NEVER prefix with `NEXT_PUBLIC_`)

| Variable | Scope | Required | Purpose |
|---|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only** | **Yes** (for OTP & admin session revocation) | Supabase `service_role` secret used strictly on the server via [`src/lib/supabase/admin.ts`](../src/lib/supabase/admin.ts) (`createSupabaseAdminClient()`) to manage 4-digit Email OTP verification (`public.email_otp_challenges`, `verify_or_increment_otp_attempt`, `get_auth_user_for_otp`) and immediately ban/revoke active auth sessions when an administrator suspends a user (`revoke_user_auth_sessions`). |
| `OTP_HASH_SECRET` | **Server only** | **Yes in production** (`>= 16` chars) | Dedicated HMAC-SHA256 secret used by [`src/features/authentication/otp-service.ts`](../src/features/authentication/otp-service.ts) to hash 4-digit OTP challenges alongside a per-challenge random salt. Generate with `openssl rand -hex 32`. **Never falls back to `SUPABASE_SERVICE_ROLE_KEY`.** In local development (`NODE_ENV !== "production"`), a dev-only fallback is used with a console warning. |
| `CRON_SECRET` | **Server only** | **Yes before enabling auto-cancellation cron** (`>= 16` chars) | Dedicated bearer secret authenticating server-side scheduled calls to [`/api/cron/cancel-expired-requests`](../src/app/api/cron/cancel-expired-requests/route.ts) (`Authorization: Bearer <CRON_SECRET>`). Verified in constant time via SHA-256 + `crypto.timingSafeEqual`. Fails closed (`503`) if unset. Generate with `openssl rand -hex 32`. **NEVER prefix with `NEXT_PUBLIC_`.** |
| `SENTRY_DSN` | **Server only** | Optional | Optional server/edge override DSN for [`src/instrumentation.ts`](../src/instrumentation.ts). Falls back to `NEXT_PUBLIC_SENTRY_DSN` when omitted. |
| `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT` | **Build / CI only** | Optional | Enables automatic Sentry source-map upload during `next build` (with source maps deleted after upload). **NEVER prefix `SENTRY_AUTH_TOKEN` with `NEXT_PUBLIC_`.** |
| `AI_API_KEY` | **Server only** | **Yes** (for live OpenRouter LLM assistant) | Secret API key for the approved OpenRouter / OpenAI Chat Completions-compatible provider. Consumed strictly on the server via [`src/lib/ai/client.ts`](../src/lib/ai/client.ts). **NEVER prefix with `NEXT_PUBLIC_`.** |
| `AI_BASE_URL` | **Server only** | Optional (defaults to `https://openrouter.ai/api/v1`) | Base URL of the OpenAI-compatible Chat Completions provider (no trailing slash). Defaults to OpenRouter (`https://openrouter.ai/api/v1`). |
| `AI_MODEL` | **Server only** | Optional (defaults to `openai/gpt-4o-mini`) | Approved OpenRouter model identifier passed to `/chat/completions` (e.g., `openai/gpt-4o-mini`, `google/gemini-2.5-flash`). |
| `AI_TIMEOUT_MS` | **Server only** | Optional (defaults to `18000`) | Upstream LLM request timeout in milliseconds (clamped between `3000` and `45000`). |
| `AI_MAX_RETRIES` | **Server only** | Optional (defaults to `1`) | Transient upstream retry count for HTTP 429/500/502/503/504 (clamped `0..2`). Non-retryable `401`/`402`/`403`/`404` fail fast. |
| `AI_DAILY_BUDGET_USD` | **Server only** | Optional | Daily USD spend guardrail enforced via `checkDailyAiBudget()` against scrubbed telemetry in `public.ai_usage_logs`. |
| `AI_APP_TITLE`, `AI_APP_REFERER` | **Server only** | Optional | Optional provider attribution headers (`X-Title`, `HTTP-Referer`) for OpenRouter. |

### Email Delivery for 4-Digit OTP Codes (Server Only)

[`src/lib/email/otp-mailer.ts`](../src/lib/email/otp-mailer.ts) sends branded 4-digit OTP emails for registration and password recovery. Configure **either** Custom SMTP (Option A) **or** Resend API (Option B):

| Variable | Option | Required | Purpose |
|---|---|---|---|
| `SMTP_HOST` | Option A (SMTP) | Yes (with SMTP) | SMTP server hostname (e.g., `smtp.gmail.com` or your transactional mail host). |
| `SMTP_PORT` | Option A (SMTP) | Yes (with SMTP) | SMTP port (`465` for implicit TLS, `587` for STARTTLS). |
| `SMTP_USER` | Option A (SMTP) | Yes (with SMTP) | SMTP login username (e.g., `noreply@dalilak.example`). |
| `SMTP_PASS` | Option A (SMTP) | Yes (with SMTP) | SMTP password or 16-character App Password. |
| `SMTP_FROM_EMAIL` | Option A (SMTP) | Yes (with SMTP) | Sender email address displayed in the `From` header (e.g., `noreply@dalilak.example`). |
| `SMTP_FROM_NAME` | Option A & B | Optional | Sender display name (defaults to `دليلك | Dalilak`). |
| `RESEND_API_KEY` | Option B (Resend) | Yes (with Resend) | Resend secret API key for transactional email delivery. |
| `RESEND_FROM_EMAIL` | Option B (Resend) | Yes (with Resend) | Verified Resend sender address (e.g., `noreply@dalilak.example`). |

See [`docs/EMAIL_OTP_AND_SMTP_SETUP.md`](./EMAIL_OTP_AND_SMTP_SETUP.md) for step-by-step SMTP / Resend setup instructions.

### Built-In Security Guards (`src/lib/env.ts`)

- Throws immediately at module import time if `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_OTP_HASH_SECRET`, `NEXT_PUBLIC_CRON_SECRET`, or `NEXT_PUBLIC_SENTRY_AUTH_TOKEN` is defined.
- `getServerServiceRoleKey()`, `getOtpHashSecret()`, `getCronSecret()`, and `createSupabaseAdminClient()` throw immediately if invoked in a browser environment (`typeof window !== "undefined"`).
- Rejects placeholder strings (`your-anon-key-here`, `your-service-role-key-here`, `your-otp-hash-secret-here`, `changeme`, etc.).
- `isSupabaseConfigured()` fails closed when credentials are missing or invalid (protected/admin routes redirect to login; public queries return empty results).
- `tests/e2e/security.spec.ts` verifies that no `service_role` secret or JWT is ever leaked into client bundles or rendered HTML.

### Where to Find Supabase Values

1. Supabase Dashboard → **Project Settings → API**.
2. `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`.
3. `anon` / `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (server-only secret; treat as a root password).

## 3. Per-Environment Guidance (Vercel)

| Environment | `NEXT_PUBLIC_SITE_URL` | Supabase Project | Notes |
|---|---|---|---|
| Production | `https://<your-production-domain>` | Production project | Must configure `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, and SMTP or Resend credentials. |
| Preview | Preview URL (or stable staging domain) | **Separate** staging project | Never point preview builds at production user data. |
| Development | `http://localhost:3000` | Local CLI stack or dev project | Stored in git-ignored `.env.local`. |

`NEXT_PUBLIC_*` variables are inlined **at build time**. After changing any `NEXT_PUBLIC_*` variable in Vercel, trigger a **redeploy** for the new value to take effect.

## 4. Testing-Only Variables (Playwright)

Never set these in Vercel production. Place them in a git-ignored `.env.e2e` file or export them in your shell. Full usage is documented in [TESTING.md](./TESTING.md).

| Variable | Purpose |
|---|---|
| `PLAYWRIGHT_BASE_URL` | Run the suite against an existing site instead of starting `next start`. |
| `PLAYWRIGHT_PORT` | Port for the locally started production server (default `3000`). |
| `E2E_CUSTOMER_EMAIL` / `E2E_CUSTOMER_PASSWORD` | Dedicated customer test account. |
| `E2E_PROVIDER_EMAIL` / `E2E_PROVIDER_PASSWORD` | Dedicated provider test account. |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | Dedicated administrator test account. |
| `E2E_SERVICE_ID` | A published service owned by the E2E provider account (for request tests). |
| `E2E_ALLOW_WRITES` | Set to `1` to allow tests that create requests/reviews in the connected database. |

## 5. Rotation and Incident Handling

- If `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`, or SMTP/Resend credentials are ever exposed in logs, screenshots, or commits: **rotate them immediately** (Supabase Dashboard → Project Settings → API / mail provider), update Vercel Environment Variables, and redeploy.
- Rotating `OTP_HASH_SECRET` safely invalidates only outstanding 5-minute OTP codes (users simply request a new code).
- Rotating `NEXT_PUBLIC_SUPABASE_ANON_KEY` invalidates deployed builds that embedded the previous key; redeploy immediately after rotation.


---

## Provider Identity Verification & AI Screening (WP01 — Server-Only)

External vision AI transmission for provider identity documents is **disabled by default** (`false`) so real identity documents are never sent to OpenRouter or any third-party AI provider until Zero Data Retention (ZDR), no-training guarantees, legal notice, and project owner approval are explicitly confirmed.

| Variable | Scope | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `IDENTITY_AI_EXTERNAL_ENABLED` | Server-only | `false` | Master feature flag for external vision AI document screening. |
| `IDENTITY_AI_PRIVACY_APPROVED` | Server-only | `false` | Explicit compliance gate confirming provider privacy/ZDR review approval. |
| `IDENTITY_AI_ZDR_REQUIRED` | Server-only | `true` | Enforces OpenRouter `provider: { data_collection: "deny", zdr: true }` routing. |
| `IDENTITY_AI_MODEL` | Server-only | `openai/gpt-4o-mini` | Separately configurable vision-capable model (validated against vision allowlist). |
| `IDENTITY_AI_BASE_URL` | Server-only | `AI_BASE_URL` | Optional dedicated OpenAI-compatible vision endpoint. |
| `IDENTITY_AI_API_KEY` | Server-only | `AI_API_KEY` | Optional dedicated server-only API key (NEVER prefix with `NEXT_PUBLIC_`). |
| `IDENTITY_AI_TIMEOUT_MS` | Server-only | `15000` | Bounded timeout (`4000`–`30000` ms) for external screening calls. |
| `IDENTITY_SCREENING_DAILY_LIMIT` | Server-only | `200` | Maximum daily external screening calls before automatic manual-review fallback. |
| `IDENTITY_SCREENING_DAILY_BUDGET_USD` | Server-only | `2.00` | Daily USD budget ceiling for external identity screening calls. |
| `IDENTITY_SCREENING_BATCH_SIZE` | Server-only | `5` | Bounded job batch size claimed per scheduled cron invocation (`1`–`20`). |
| `IDENTITY_RETENTION_APPROVED_DAYS` | Server-only | `90` | Default retention window before purging approved identity document images (unless `legal_hold = true`). |
| `IDENTITY_RETENTION_REJECTED_DAYS` | Server-only | `180` | Default retention window before purging rejected/superseded identity images (unless `legal_hold = true`). |
