# Production Readiness Checklist — Dalilak

Use this checklist before authorizing any deployment to production. Do **not**
deploy without explicit sign-off from the project owner.

Related documents: [DEPLOYMENT.md](./DEPLOYMENT.md) ·
[ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) ·
[TESTING.md](./TESTING.md)

---

## 1. Code Quality, CI/CD & Build Gates

- [x] GitHub Actions CI workflow (`.github/workflows/ci.yml`) runs on every `push` to `main` and `pull_request` using Node `24.x`: `npm ci`, `messages/ar.json` ↔ `messages/en.json` key parity check, `npm run typecheck`, `npm run lint`, `npm run test:unit`, and `npm run build`.
- [x] `npm run typecheck` (`tsc --noEmit`) passes with 0 errors (0 `supabase: any` overrides remaining in `src/`).
- [x] `npm run lint` (`eslint`) passes with 0 errors and 0 warnings.
- [x] `npm run test:unit` (Node 24 native test runner covering `classify-error`, `verifyReceiptFileMagicBytes`, `sanitizeRedirectPath`, and `checkRateLimit`) passes with 0 failures (`23/23`).
- [x] `npm run build` (`next build`) succeeds cleanly against target `NEXT_PUBLIC_*` variables (`65/65` static pages + dynamic/API routes, including `/[locale]/admin/settings`, `/[locale]/provider/payment-methods`, `/[locale]/categories/[slug]`, `/[locale]/providers`, `/api/search`, and `/api/cron/cancel-expired-requests`).
- [x] Playwright public, accessibility, responsiveness, admin-guard, payments-guard (`tests/e2e/payments.spec.ts`), and security specs pass on both `desktop-chromium` and `mobile-chromium`.
- [ ] Full authenticated & write-path Playwright suite (`E2E_ALLOW_WRITES=1`) executed and green against a **staging** Supabase project populated with test customer, provider, admin accounts, published services, and a test request.

---

## 2. Security Verification

### Authentication, Authorization & Anti-Abuse
- [x] Middleware (`src/middleware.ts` → `updateSessionAndEnforceAuth` + `handleAdminProxy`) verifies JWTs server-side via a single deduplicated `supabase.auth.getUser()` + `profiles` lookup (never `getSession()`).
- [x] Protected route prefixes (`/account`, `/customer`, `/profile`, `/workspace`, `/provider`, `/admin`, `/dashboard`) redirect guests to localized `/[locale]/login` with sanitized `next` parameter.
- [x] Open-redirect protection (`sanitizeRedirectPath`) rejects protocol-relative (`//`), backslash, and external `://` redirect targets; `auth/callback` strictly locks redirects to the trusted site origin.
- [x] Account enumeration mitigated in `forgotPasswordAction` and `resendEmailOtpAction`; `/reset-password` pre-validates recovery sessions server-side.
- [x] Suspended users (`is_active = false` / `account_status = 'suspended'`) are blocked by middleware, database RLS/triggers, and admin-triggered session revocation.
- [x] Admin routes (`/admin`, `/admin/dashboard`, `/admin/users`, `/admin/categories`, `/admin/settings`) and payment participant checks (`payment-receipt-actions.ts`) consistently enforce server-side `admin_roles` / active-admin verification.
- [x] Distributed-ready rate limiting (`src/lib/security/rate-limit.ts`) applied to `/api/search`, authentication, and OTP flows (Upstash Redis REST with bounded in-memory fallback when Redis is unconfigured).

### Database Row Level Security (RLS) & RPC Hardening
- [x] All **28** timestamped migrations (`20261110000001` through `20261130000037`) follow strict chronological lexicographical ordering (`supabase db push` compatible).
- [x] RLS is enabled on all **20** `public.*` tables:
  `admin_audit_logs`, `admin_roles`, `categories`, `email_otp_challenges`, `locations`, `notifications`, `payment_receipt_audit_logs`, `payment_receipts`, `platform_setting_audit_logs`, `platform_settings`, `portfolio_items`, `profiles`, `provider_payment_methods`, `provider_profiles`, `qualifications`, `request_status_history`, `reviews`, `service_requests`, `services`, `subcategories`.
- [x] Privilege escalation trigger (`protect_profile_privileged_columns`) prevents non-admin authenticated users from modifying `role`, `is_active`, or `account_status`.
- [x] Database RPC hardening (`20261130000037`): `public.search_marketplace` bounds token/city-alias array sizes, element lengths, and pagination offsets against DoS; `public.is_account_active` restricts non-admin callers to their own `auth.uid()`; order notification triggers respect `preferred_locale`.
- [x] Opt-in public provider contact details and request counterpart profiles are served exclusively via tightly scoped `SECURITY DEFINER` RPCs (`get_public_provider_contact`, `get_request_counterpart_profile`) and `public.public_profiles` view (`20261128000031`, `20261128000032`).
- [ ] Verified in the target production Supabase project via `pg_tables` / `pg_policies` SQL queries (see [DEPLOYMENT.md §2.4](./DEPLOYMENT.md)).

### Storage Buckets & Access Control (5 Buckets)
- [x] `avatars` (public read, 2 MB, JPEG/PNG/WebP, owner-folder write).
- [x] `service-images` (public read, 5 MB, JPEG/PNG/WebP, owner-folder write, owner/admin delete).
- [x] `portfolio` (public read, 5 MB, JPEG/PNG/WebP, owner-folder write, owner/admin delete).
- [x] `provider-documents` (**private**, `public = false`, 5 MB, PDF/JPEG/PNG/WebP, fail-closed read restricted to owner or active admin/moderator).
- [x] `payment-receipts` (**private**, `public = false`, 5 MB, PDF/JPEG/PNG/WebP, magic-bytes verified via `verifyReceiptFileMagicBytes`, short-lived signed URLs restricted to request participants or active admins).
- [ ] Verified in the target production Supabase Dashboard that both `provider-documents` and `payment-receipts` show **Private**.

### Secrets & HTTP Hardening
- [x] `SUPABASE_SERVICE_ROLE_KEY` is never prefixed with `NEXT_PUBLIC_`; `src/lib/env.ts` throws at import time if `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is ever set, and `createSupabaseAdminClient()` (`src/lib/supabase/admin.ts`) throws if invoked in browser code.
- [x] Server-only `createSupabaseAdminClient()` usage is strictly confined to protected backend modules:
  - `src/features/authentication/actions.ts` & `src/features/authentication/otp-service.ts` (email OTP challenge & auth lookup)
  - `src/features/admin/users/actions/user-management-actions.ts` (revoking sessions upon user suspension)
  - `src/features/notifications/server/create-notification.ts` (`server-only` notification insertion)
  - `src/features/requests/server/auto-cancel-expired-requests.ts` (`server-only` cron expiration RPC runner)
- [x] Per-request nonce `Content-Security-Policy` is enforced in `src/middleware.ts` and wired to the theme initialization script in `src/app/[locale]/layout.tsx`.
- [x] `next.config.ts` disables `X-Powered-By` and sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security`.
- [x] Verified via `tests/e2e/security.spec.ts` that no `service_role` secret/JWT appears in rendered HTML or `/_next/static/*.js` bundles, and `/.env*` returns `404`.

---

## 3. Environment, Supabase & Vercel Configuration

- [ ] Dedicated production Supabase project created (strictly separate from staging/dev).
- [ ] Custom SMTP (or Resend API key) configured for OTP and Auth emails (do not launch on the rate-limited built-in mailer).
- [ ] Email confirmation policy and password policy reviewed in Supabase Auth.
- [ ] Supabase **Site URL** and **Redirect URLs** (`/ar/auth/callback`, `/en/auth/callback`, `/**`) set to the final production HTTPS origin.
- [ ] All 28 timestamped migrations (`20261110000001`–`20261130000037`) applied in order (see [DEPLOYMENT.md §2.3](./DEPLOYMENT.md)).
- [ ] Initial administrator promoted via SQL editor and initial marketplace categories created via `/admin/categories`.
- [ ] Vercel Production environment variables configured (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, SMTP/Resend variables, and `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` for distributed rate limiting) — no `E2E_*` / `PLAYWRIGHT_*` variables present.
- [ ] Custom domain DNS configured, HTTPS certificate active, and canonical redirect (`apex` ↔ `www`) verified.

---

## 4. Accessibility, Localization & Responsiveness

- [x] English (`lang="en" dir="ltr"`) and Arabic (`lang="ar" dir="rtl"`) verified across desktop (`1280×800`) and mobile (`360×800` & `393×851`) with zero horizontal overflow across public pages, auth pages, request/payment flows, and mobile-first admin views (`UserTable`, `CategoryTable`).
- [x] `SkipToContentLink` targeting `#main-content` is present across `PublicShell`, `DashboardShell`, `AdminShell`, and `AuthShell`.
- [x] Keyboard `Tab` navigation reaches interactive controls with visible focus indicators; icon-only buttons and form inputs carry accessible names/labels; destructive controls satisfy WCAG AA (`>= 4.5:1`) in both Light and Dark modes.
- [x] `prefers-reduced-motion: reduce` honored via `<MotionConfig reducedMotion="user">`, SSR-safe `motion-primitives.tsx`, and `.motion-reduce-visible` CSS fallback.
- [x] Localized 404 pages work in both English (`/en/...`) and Arabic (`/ar/...`) via `src/app/[locale]/[...rest]/page.tsx` and `src/app/[locale]/not-found.tsx`.
- [x] Loading (`loading.tsx`) and error (`error.tsx`) boundaries present on public discovery, search, provider profile, and service detail segments.

---

## 5. Post-Deployment Smoke Verification

- [ ] Run read-only Playwright smoke suite against the live production URL (`PLAYWRIGHT_BASE_URL=https://<domain>` without `E2E_ALLOW_WRITES`).
- [ ] Confirm `/ar` and `/en` load cleanly, `LanguageSwitcher` works, and `Cairo` fonts render without layout breakage.
- [ ] Verify sign-up OTP confirmation e-mail and password-reset e-mail delivery via production SMTP/Resend.
- [ ] Confirm non-admin users receive `admin_access_denied` when navigating to `/admin`, and unauthenticated guests are redirected to `/login` from `/provider/payment-methods`.
- [ ] Confirm file uploads work for `avatars`/`service-images`/`portfolio` and both `provider-documents` and `payment-receipts` remain inaccessible to unauthenticated HTTP requests.

---

## 6. Operational Notes & Optional Follow-Ups

1. **Authenticated & write-path E2E tests require dedicated staging fixtures**
   - Authenticated workspace, admin, request-lifecycle, payment-receipt, and review write-path E2E specs are intentionally skipped when `E2E_*` credentials or `E2E_ALLOW_WRITES=1` are absent. Provision dedicated staging accounts and execute the full write-path suite before production launch.
2. **Upstash Redis configuration for multi-instance rate limiting**
   - Without `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`, `src/lib/security/rate-limit.ts` safely falls back to a bounded per-instance in-memory store (logging a single production warning). Configure Upstash Redis in Vercel Production for strict cross-instance rate limiting.
3. **Next.js 15 streaming HTTP `200` on dynamic segments with `loading.tsx`**
   - `/[locale]/providers/[slug]` and `/[locale]/services/[id]` include `loading.tsx` Suspense boundaries. When an unknown slug/ID triggers `notFound()`, Next.js 15 streams HTTP `200` headers to browser User-Agents while rendering the localized `404 — Page Not Found` page and injecting `<meta name="robots" content="noindex">`. Unmatched routes handled by `[locale]/[...rest]/page.tsx` return HTTP `404`.
4. **Playwright managed Chromium download on restricted networks**
   - Where `cdn.playwright.dev` cannot be reached, run Playwright with `PLAYWRIGHT_CHANNEL=chrome` (or `msedge`) to drive the installed system browser.
5. **Scheduled auto-cancellation cron activation**
   - `GET /api/cron/cancel-expired-requests` is protected by `CRON_SECRET` and executes `cancel_expired_pending_service_requests`. Enable the Vercel Cron or Supabase `pg_cron` schedule only when approved by the project owner.
