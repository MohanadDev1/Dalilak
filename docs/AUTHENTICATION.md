# Supabase Integration & Authentication Architecture (T-006)

## 1. Overview

MASARIK integrates **Supabase Auth** using `@supabase/ssr` and the **Next.js App Router** with full bilingual support (**Arabic RTL `/ar`** and **English LTR `/en`**).

### Core Business Rule: Unified Account Identity vs. Provider Status
- Every registered user receives **one unified account identity**:
  - `auth.users`: Managed by Supabase Auth.
  - `public.profiles`: Automatically provisioned 1:1 via the PostgreSQL trigger `on_auth_user_created` (`public.handle_new_auth_user()`), defaulting to `role = 'user'`.
- Professional provider status (`public.provider_profiles`) is **strictly decoupled** from authentication.
- A normal user can register once, request services immediately in Customer mode, and activate a `provider_profiles` record later without ever creating a second account or separate login credentials.

---

## 2. Supabase Client Architecture (`src/lib/supabase/`)

| Module | Environment | Purpose |
|---|---|---|
| `src/lib/supabase/browser.ts` | Client (`"use client"`) | Exports `createSupabaseBrowserClient()` using `createBrowserClient<Database>` from `@supabase/ssr`. Uses only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. |
| `src/lib/supabase/server.ts` | Server (RSC, Server Actions, Route Handlers) | Exports `createSupabaseServerClient()` using `createServerClient<Database>` wired to Next.js async `cookies()` with `sameSite: "lax"` and `secure` in production. |
| `src/lib/supabase/middleware.ts` | Edge / Middleware | Exports `updateSessionAndEnforceAuth()`, composed with `next-intl` in `src/middleware.ts`. Calls `supabase.auth.getUser()` to revalidate JWTs, refresh expired tokens, and enforce route access boundaries. |

### Security Guarantees
1. **No Exposed Service Role Secrets**: `SUPABASE_SERVICE_ROLE_KEY` is never prefixed with `NEXT_PUBLIC_` and `src/lib/env.ts` throws immediately if a client bundle attempts to access `getServerServiceRoleKey()` or if `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is defined.
2. **Server-Side Token Verification**: Server guards (`getCurrentAuthUser`, `getAuthenticatedAccountContext`, `requireAuthenticatedUser`, `requirePlatformRole`) and middleware always call `supabase.auth.getUser()` rather than `getSession()`.
3. **Never Trust Client User IDs**: Mutations and profile lookups derive the user ID exclusively from the server-verified `supabase.auth.getUser()` response.
4. **Dual Validation**: Every authentication flow (`loginAction`, `registerAction`, `forgotPasswordAction`, `updatePasswordAction`) validates inputs on the client via React Hook Form + Zod (`src/features/authentication/schemas.ts`) and re-validates the exact same schema on the server.
5. **Open-Redirect Protection**: Post-login `next` URL parameters are sanitized via `sanitizeRedirectPath()` to allow only internal relative paths.

---

## 3. Localized Authentication Routes

| Route | Purpose |
|---|---|
| `/[locale]/login` (`/ar/login`, `/en/login`) | Email & password sign-in with validation, password visibility toggle, loading state, and error/success alerts. |
| `/[locale]/register` (`/ar/register`, `/en/register`) | Unified account registration with password complexity checks, email verification support, and single-account notice. |
| `/[locale]/forgot-password` (`/ar/forgot-password`, `/en/forgot-password`) | Password recovery link request via `supabase.auth.resetPasswordForEmail`. |
| `/[locale]/reset-password` (`/ar/reset-password`, `/en/reset-password`) | Password update screen reached after verifying a password recovery callback link. |
| `/[locale]/auth/callback` | Route Handler exchanging PKCE `code` or OTP `token_hash` for a cookie-backed session. |
| `/[locale]/account` (`/ar/account`, `/en/account`) | Protected customer workspace demonstrating server-enforced session verification, shared identity (`profiles`), separate provider status (`provider_profiles`), and sign-out (`SignOutButton`). |

---

## 4. Environment Configuration Required

To enable live Supabase authentication:

1. Copy `.env.example` to `.env.local`:
   ```bash
   cp .env.example .env.local
   ```
2. Populate `.env.local` with your Supabase project credentials:
   ```dotenv
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   NEXT_PUBLIC_SUPABASE_URL=https://<your-project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<your-anon-public-key>
   SUPABASE_SERVICE_ROLE_KEY=<your-service-role-secret-key>
   ```
3. Apply the SQL migrations in `supabase/migrations/` (`20261110000001` through `20261110000005`).
4. In the Supabase Dashboard (**Authentication → URL Configuration**):
   - Set **Site URL** to `http://localhost:3000` (or production URL).
   - Add Redirect URLs:
     - `http://localhost:3000/ar/auth/callback`
     - `http://localhost:3000/en/auth/callback`
     - `http://localhost:3000/**`
