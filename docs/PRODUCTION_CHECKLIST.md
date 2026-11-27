# Production Readiness Checklist — Dalilak

Use this checklist before authorizing any deployment to production. Do **not**
deploy without explicit sign-off from the project owner.

Related documents: [DEPLOYMENT.md](./DEPLOYMENT.md) ·
[ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) ·
[TESTING.md](./TESTING.md)

---

## 1. Code Quality & Build Gates

- [x] `npm run typecheck` (`tsc --noEmit`) passes with 0 errors.
- [x] `npm run lint` (`eslint`) passes with 0 errors and 0 warnings.
- [x] `npm run build` (`next build`) succeeds cleanly against target `NEXT_PUBLIC_*` variables (`58/58` static pages).
- [x] Playwright public, accessibility, responsiveness, and security specs pass on both `desktop-chromium` and `mobile-chromium` (`149 passed, 61 skipped, 0 failed`).
- [ ] Full authenticated & write-path Playwright suite (`E2E_ALLOW_WRITES=1`) executed and green against a **staging** Supabase project populated with test customer, provider, admin accounts, and at least one published service.

---

## 2. Security Verification

### Authentication & Authorization
- [x] Middleware (`src/middleware.ts` → `updateSessionAndEnforceAuth` + `handleAdminProxy`) verifies JWTs server-side via `supabase.auth.getUser()` (never `getSession()`).
- [x] Protected route prefixes (`/account`, `/customer`, `/profile`, `/workspace`, `/provider`, `/admin`, `/dashboard`) redirect guests to localized `/[locale]/login` with sanitized `next` parameter.
- [x] Open-redirect protection (`sanitizeRedirectPath`) rejects protocol-relative (`//`), backslash, and external `://` redirect targets.
- [x] Suspended users (`is_active = false` / `account_status = 'suspended'`) are blocked by middleware and database RLS/triggers.
- [x] Admin routes (`/admin`, `/admin/dashboard`, `/admin/users`, `/admin/categories`) enforce server-side admin verification in both `src/proxy.ts` and server actions (`src/features/admin/lib/admin-permissions.ts`).

### Database Row Level Security (RLS)
- [x] Migrations enable RLS on all 14 `public.*` tables (`admin_audit_logs`, `admin_roles`, `categories`, `locations`, `notifications`, `portfolio_items`, `profiles`, `provider_profiles`, `qualifications`, `request_status_history`, `reviews`, `service_requests`, `services`, `subcategories`).
- [x] Privilege escalation trigger (`protect_profile_privileged_columns`) prevents non-admin authenticated users from changing `role`, `is_active`, or `account_status`.
- [ ] Verified in the target production Supabase project via `pg_tables` / `pg_policies` SQL queries (see [DEPLOYMENT.md §2.4](./DEPLOYMENT.md)).

### Storage Buckets & Access Control
- [x] `avatars` (public read, 2 MB, JPEG/PNG/WebP, owner-folder write).
- [x] `service-images` (public read, 5 MB, JPEG/PNG/WebP, owner-folder write, owner/admin delete).
- [x] `portfolio` (public read, 5 MB, JPEG/PNG/WebP, owner-folder write, owner/admin delete).
- [x] `provider-documents` (**private**, `public = false`, 5 MB, PDF/JPEG/PNG/WebP, read restricted to owner or moderator/admin).
- [ ] Verified in the target production Supabase Dashboard that `provider-documents` shows **Private**.

### Secrets & HTTP Hardening
- [x] `SUPABASE_SERVICE_ROLE_KEY` is never prefixed with `NEXT_PUBLIC_` and is not called anywhere in `src/` application code.
- [x] `src/lib/env.ts` throws at import time if `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY` is ever set, and throws if `getServerServiceRoleKey()` is invoked in a browser context.
- [x] `next.config.ts` disables `X-Powered-By` and sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and `Strict-Transport-Security`.
- [x] Verified via `tests/e2e/security.spec.ts` that no `service_role` secret/JWT appears in rendered HTML or `/_next/static/*.js` bundles, and `/.env*` returns `404`.

---

## 3. Environment, Supabase & Vercel Configuration

- [ ] Dedicated production Supabase project created (strictly separate from staging/dev).
- [ ] Custom SMTP configured in Supabase Auth (do not launch on the rate-limited built-in mailer).
- [ ] Email confirmation policy and password policy reviewed in Supabase Auth.
- [ ] Supabase **Site URL** and **Redirect URLs** (`/ar/auth/callback`, `/en/auth/callback`, `/**`) set to the final production HTTPS origin.
- [ ] All migrations applied in the explicit required order (see [DEPLOYMENT.md §2.3](./DEPLOYMENT.md)).
- [ ] Initial administrator promoted via SQL editor and initial marketplace categories created via `/admin/categories`.
- [ ] Vercel Production environment variables configured (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`) — no `E2E_*` / `PLAYWRIGHT_*` variables present.
- [ ] Custom domain DNS configured, HTTPS certificate active, and canonical redirect (`apex` ↔ `www`) verified.

---

## 4. Accessibility, Localization & Responsiveness

- [x] English (`lang="en" dir="ltr"`) and Arabic (`lang="ar" dir="rtl"`) verified on desktop (`1280×800`) and mobile (`393×851`) with zero horizontal overflow across public pages.
- [x] Keyboard `Tab` navigation reaches interactive controls with visible focus indicators; icon-only buttons and form inputs carry accessible names/labels.
- [x] `prefers-reduced-motion: reduce` honored via `<MotionConfig reducedMotion="user">`, SSR-safe `motion-primitives.tsx`, and `.motion-reduce-visible` CSS fallback (content is immediately visible at `opacity: 1`).
- [x] Localized 404 pages work in both English (`/en/...`) and Arabic (`/ar/...`) via `src/app/[locale]/[...rest]/page.tsx` and `src/app/[locale]/not-found.tsx`.
- [x] Loading (`loading.tsx`) and error (`error.tsx`) boundaries present on public discovery, search, provider profile, and service detail segments.

---

## 5. Post-Deployment Smoke Verification

- [ ] Run read-only Playwright smoke suite against the live production URL (`PLAYWRIGHT_BASE_URL=https://<domain>` without `E2E_ALLOW_WRITES`).
- [ ] Confirm `/ar` and `/en` load cleanly, locale switcher works, and fonts render without layout breakage.
- [ ] Verify sign-up confirmation e-mail and password-reset e-mail delivery via production SMTP.
- [ ] Confirm non-admin users receive `admin_access_denied` when navigating to `/admin`.
- [ ] Confirm file uploads work for `avatars`/`service-images`/`portfolio` and `provider-documents` remains inaccessible to unauthenticated HTTP requests.

---

## 6. Known Issues & Follow-Up Hardening

These items were verified during T-029 QA and intentionally documented rather
than masked or patched invasively:

1. **Supabase migration filename ordering (`024_*` and `025_*`)**
   - `supabase/migrations/024_admin_roles.sql` is a byte-identical duplicate of `20261110000024_admin_roles.sql`, and `025_user_account_status.sql` uses a 3-digit prefix rather than a 14-digit timestamp.
   - Lexicographical migration tools (`supabase db push`) sort `024_*` and `025_*` before `20261110000001_*`, which fails on a fresh database. Follow the explicit order in [DEPLOYMENT.md §2.3](./DEPLOYMENT.md) until the team coordinates renaming `025_user_account_status.sql` to a timestamped name and removing the duplicate `024_admin_roles.sql`.
   - `supabase/full_setup.sql` is currently an empty (0-byte) file and must not be run.

2. **Authenticated & write-path E2E tests require dedicated staging fixtures**
   - The connected development Supabase project contains active categories but no published providers/services and no dedicated `E2E_*` test credentials.
   - Consequently, authenticated workspace, admin, request-lifecycle, and review E2E specs are intentionally **skipped** when credentials/data are absent. Provision dedicated staging accounts and run the full suite (`E2E_ALLOW_WRITES=1`) before production launch.

3. **Public provider contact visibility under `profiles_select_own_or_staff` RLS**
   - `public.profiles` restricts `SELECT` to the owning user or staff (`profiles_select_own_or_staff`). While `src/features/providers/queries.ts` and `src/features/services/queries.ts` check `is_phone_visible` / `is_email_visible`, external visitors querying `profiles` via the anon/user client cannot read another user's `profiles` row directly.
   - This fails **closed** (private phone numbers and e-mails are never exposed). However, if you want providers who explicitly enable `is_phone_visible = true` or `is_email_visible = true` to display direct call/WhatsApp/e-mail buttons to external visitors, add a dedicated `SECURITY DEFINER` RPC returning only opted-in public contact fields for published providers.

4. **Strict Content-Security-Policy (CSP) not yet enabled**
   - `next.config.ts` sets baseline security headers (`nosniff`, `SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`) and disables `X-Powered-By`, but omits `Content-Security-Policy` because `src/app/[locale]/layout.tsx` injects a static inline theme script (`THEME_INIT_SCRIPT`) and images load dynamically from the Supabase project origin.
   - Recommended follow-up: implement a per-request nonce CSP in middleware allowing `'self'` + `NEXT_PUBLIC_SUPABASE_URL`.

5. **Next.js 15 streaming HTTP `200` on dynamic segments with `loading.tsx`**
   - `/[locale]/providers/[slug]` and `/[locale]/services/[id]` include `loading.tsx` Suspense boundaries. When an unknown slug/ID triggers `notFound()`, Next.js 15 streams HTTP `200` headers to browser User-Agents while rendering the localized `404 — Page Not Found` page and injecting `<meta name="robots" content="noindex">`. Unmatched routes handled by `[locale]/[...rest]/page.tsx` return HTTP `404`.

6. **Playwright managed Chromium download on restricted networks**
   - Where `cdn.playwright.dev` cannot be reached, run Playwright with `PLAYWRIGHT_CHANNEL=chrome` (or `msedge`) to drive the installed system browser.

7. **Dev/runtime dependency advisories (`npm audit`)**
   - Installing `@playwright/test` reported `9 vulnerabilities (7 moderate, 2 high)` across transitive packages. Review `npm audit` output and patch production-reachable advisories prior to launch.
