# Supabase Integration & Authentication Architecture — Dalilak

## 1. Overview

Dalilak integrates **Supabase Auth** with `@supabase/ssr`, the **Next.js 15 App Router**, a hardened **4-digit Email OTP** verification & password recovery system, and **Fail-Closed** account suspension enforcement across both **Arabic RTL (`/ar`)** and **English LTR (`/en`)**.

### Core Business Rule: Unified Account Identity vs. Provider Status
- Every registered user receives **one unified account identity**:
  - `auth.users`: Managed by Supabase Auth.
  - `public.profiles`: Automatically provisioned 1:1 via `on_auth_user_created` (`public.handle_new_auth_user()`), defaulting to `role = 'user'`, `is_active = true`, `account_status = 'active'`.
- Professional provider status (`public.provider_profiles`) is **strictly decoupled** from authentication.
- A standard user can register once, browse and request services immediately as a Customer, and activate a `provider_profiles` workspace later without creating a second account.

---

## 2. Supabase Client Architecture (`src/lib/supabase/`)

| Module | Environment | Purpose |
|---|---|---|
| [`src/lib/supabase/browser.ts`](../src/lib/supabase/browser.ts) | Client (`"use client"`) | Exports `createSupabaseBrowserClient()` (`createBrowserClient<Database>`). Uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. |
| [`src/lib/supabase/server.ts`](../src/lib/supabase/server.ts) | Server (RSC, Server Actions, Route Handlers) | Exports `createSupabaseServerClient()` (`createServerClient<Database>`) wired to Next.js async `cookies()` with `sameSite: "lax"` and `secure` in production. |
| [`src/lib/supabase/middleware.ts`](../src/lib/supabase/middleware.ts) | Edge / Middleware | Exports `updateSessionAndEnforceAuth()`, composed with `next-intl` and `src/proxy.ts` in `src/middleware.ts`. Calls `supabase.auth.getUser()`, verifies active account status **Fail-Closed**, refreshes tokens, and enforces guest/protected/admin route boundaries. |
| [`src/lib/supabase/admin.ts`](../src/lib/supabase/admin.ts) | **Server-Only** (never imported in client code) | Exports `createSupabaseAdminClient()` and `isSupabaseAdminConfigured()` using `SUPABASE_SERVICE_ROLE_KEY` (with `persistSession: false`, `autoRefreshToken: false`). Used strictly for 4-digit Email OTP verification and immediate session revocation when admins suspend accounts. |

---

## 3. 4-Digit Email OTP Verification & Password Recovery

Because Supabase Auth enforces a built-in minimum of 6 digits for native email OTPs, Dalilak implements a server-enforced **4-digit numeric OTP** system backed by real `@supabase/ssr` sessions:

- **Core Modules**:
  - [`src/features/authentication/otp-service.ts`](../src/features/authentication/otp-service.ts) — Cryptographic 4-digit code generation, HMAC-SHA256 hashing (`OTP_HASH_SECRET` + per-challenge random salt), cooldown & hourly rate-limit checks, atomic verification, and Supabase session issuance.
  - [`src/lib/email/otp-mailer.ts`](../src/lib/email/otp-mailer.ts) — Sends bilingual Dalilak HTML/text emails containing the 4-digit code via **SMTP (Nodemailer)** or **Resend API**.
  - [`src/features/authentication/actions.ts`](../src/features/authentication/actions.ts) — Server Actions (`registerAction`, `loginAction`, `verifyEmailOtpAction`, `resendEmailOtpAction`, `forgotPasswordAction`, `updatePasswordAction`, `logoutAction`).
- **Database Tables & Atomic RPCs** (Migrations `20261127000028`, `20261127000029`, `20261128000032`):
  - `public.email_otp_challenges` — Stores only `code_hash` + `salt` (never plaintext codes), `purpose` (`'signup'` | `'recovery'`), `attempts`, `max_attempts`, `expires_at`, and `consumed_at`. RLS enabled with zero `anon`/`authenticated` policies (`service_role` only).
  - `public.verify_or_increment_otp_attempt(p_challenge_id, p_code_hash)` — Locks the challenge row (`FOR UPDATE`) and atomically checks expiry, consumption, attempt cap (`5`), and hash match inside a single PostgreSQL transaction, eliminating TOCTOU brute-force races on the 4-digit code space.
  - `public.get_auth_user_for_otp(p_email)` — Server-only lookup to verify user existence and `email_confirmed_at` without listing all auth users.
- **Security Controls**:
  - **5-minute expiry**, **max 5 attempts per code**, **60-second resend cooldown**, and **max 5 sends per hour**.
  - `OTP_HASH_SECRET` is **strictly required in production** (`>= 16` chars) and **never falls back** to `SUPABASE_SERVICE_ROLE_KEY`.
  - `resendEmailOtpAction` blocks `signup` resends for already-confirmed accounts and validates timestamps against server time (never trusting client clock skew).
  - Upon successful verification, the server marks the challenge consumed, confirms the user (for `signup`) or issues a recovery/magiclink token via `admin.auth.admin.generateLink`, and establishes real `@supabase/ssr` cookies via `supabase.auth.verifyOtp({ token_hash, type })`.

---

## 4. Fail-Closed Account Suspension & Session Revocation

Suspended accounts (`profiles.is_active = false` / `account_status = 'suspended'`) are blocked consistently across every layer:

1. **Middleware & Proxy (`src/middleware.ts`, `src/lib/supabase/middleware.ts`, `src/proxy.ts`)**:
   - Every authenticated request queries `profiles.is_active` and fails **closed** if `profile === null`, the query errors, or `is_active !== true`: cookies are signed out and the user is redirected to `/[locale]/login?error=account_deactivated`.
   - `src/middleware.ts` short-circuits immediately whenever a redirect `Location` header is already set so `handleAdminProxy` never overwrites `?error=account_deactivated`.
2. **Server Guards (`src/features/authentication/queries.ts`)**:
   - `getCurrentAuthUser()`, `getAuthenticatedAccountContext()`, `requireAuthenticatedUser()`, `requirePlatformRole()`, and `resolveActiveMutationUser()` all verify active `profiles.is_active = true` fail-closed (using `React.cache()` per HTTP request for efficiency).
3. **Auth Callbacks & Password Resets**:
   - `/[locale]/(auth)/auth/callback/route.ts` and `updatePasswordAction` reject suspended accounts and revoke their session immediately.
4. **Immediate Admin Session Revocation (`updateUserAccountStatusAction`)**:
   - When an administrator suspends a user via `admin_set_user_account_status`, the server also bans the account in Supabase Auth (`ban_duration: "876000h"`) and purges active rows in `auth.sessions` / `auth.refresh_tokens` via `public.revoke_user_auth_sessions` (Migration `20261128000034`). Reactivating clears the ban (`ban_duration: "none"`).
5. **Storage Bucket RLS**:
   - `INSERT`, `UPDATE`, and `DELETE` policies on `avatars`, `service-images`, `portfolio`, `provider-documents`, and `payment-receipts` all require `public.is_account_active((select auth.uid()))` so suspended users cannot upload or tamper with files even with a cached JWT.

---

## 5. Additional Security Guarantees

- **Server-Side Token Verification**: Always calls `supabase.auth.getUser()` rather than trusting unverified `getSession()` cookies.
- **Never Trust Client User IDs**: Mutations derive `user.id` strictly from server-verified auth context.
- **Dual Validation**: Client forms (React Hook Form + Zod) and Server Actions enforce identical schemas (`src/features/authentication/schemas.ts`).
- **Open-Redirect Protection**: Post-login `next` URL parameters are sanitized via `sanitizeRedirectPath()` to allow only internal relative paths.

---

## 6. Localized Authentication & Workspace Routes

| Route | Access | Purpose |
|---|---|---|
| `/[locale]/login` | Guest only | Email & password sign-in with localized validation, password visibility toggle, and `?error=account_deactivated` feedback. |
| `/[locale]/register` | Guest only | Unified account registration + inline 4-digit Email OTP verification step. |
| `/[locale]/forgot-password` | Guest only | 4-digit Email OTP password recovery initiation & code verification. |
| `/[locale]/reset-password` | Recovery / Auth | Sets a new password after OTP or callback verification (blocks suspended accounts). |
| `/[locale]/auth/callback` | Public callback | Exchanges PKCE `code` or `token_hash` for cookies and verifies `profiles.is_active` fail-closed. |
| `/[locale]/customer/dashboard` | Protected (active user) | Primary Customer dashboard; `/[locale]/account` redirects here while preserving query parameters (e.g. `?error=admin_access_denied`). |
| `/[locale]/provider/dashboard` & `/[locale]/workspace` | Protected (active user) | Provider workspace, profile editor, services, portfolio, qualifications, requests, and payment methods. |
| `/[locale]/admin/*` | Protected (`admin` / `moderator`) | Administration dashboard (`/admin/dashboard`, `/admin/users`, `/admin/categories`) guarded by `requireAdminAccess()` and `src/proxy.ts`. |

---

## 7. Environment Configuration Required

1. Copy `.env.example` to `.env.local` and set:
   - `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`, `OTP_HASH_SECRET`
   - Either `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`SMTP_FROM_EMAIL` or `RESEND_API_KEY`/`RESEND_FROM_EMAIL`
2. Apply all chronological migrations in `supabase/migrations/` (`20261110000001` through `20261128000035`).
3. Configure **Site URL** and **Redirect URLs** (`/<locale>/auth/callback`) in Supabase Dashboard → **Authentication → URL Configuration**.
