# Testing Guide — Dalilak

This document explains how to run every automated verification check in Dalilak,
what each Playwright end-to-end spec covers, and how authenticated/write tests
are safely gated so unexecuted flows are never misreported as passing.

Related documents: [DEPLOYMENT.md](./DEPLOYMENT.md) ·
[ENVIRONMENT_VARIABLES.md](./ENVIRONMENT_VARIABLES.md) ·
[PRODUCTION_CHECKLIST.md](./PRODUCTION_CHECKLIST.md)

---

## 1. Quick Verification Commands

```bash
# Static & build quality gates
npm run typecheck        # tsc --noEmit
npm run lint             # eslint
npm run build            # next build (production bundle)
npm run verify           # runs typecheck && lint && build in sequence

# End-to-end tests (run `npm run build` first — Playwright starts `next start`)
npm run test:e2e         # runs both desktop-chromium and mobile-chromium
npm run test:e2e:ui      # interactive Playwright UI runner
npm run test:e2e:headed  # visible browser window
npm run test:e2e:report  # opens the last HTML report in playwright-report/
```

### Browser Setup (Playwright)

Install Playwright's managed Chromium once per machine:

```bash
npm run test:e2e:install   # npx playwright install chromium
```

If `cdn.playwright.dev` is unreachable or blocked on your network, point
Playwright at an already-installed Chrome or Edge browser via
`PLAYWRIGHT_CHANNEL`:

```powershell
# Windows PowerShell
$env:PLAYWRIGHT_CHANNEL = "chrome"   # or "msedge"
npm run test:e2e
```

```bash
# macOS / Linux
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

### Running Against an Existing or Deployed Environment

By default `playwright.config.ts` spawns `npm run start -- --port 3000` (using
your latest `npm run build`). To test an already-running local server or staging
deployment instead:

```bash
PLAYWRIGHT_BASE_URL=https://staging.example.com npm run test:e2e
```

> **Never set `E2E_ALLOW_WRITES=1` against a production database.**

---

## 2. Test Suite Inventory (`tests/e2e/`)

All specs run in two Playwright projects defined in `playwright.config.ts`:
- **`desktop-chromium`**: Desktop Chrome (`1280×800`)
- **`mobile-chromium`**: Pixel 5 mobile viewport (`393×851`, touch enabled)

| Spec File | Scope | Data Requirement |
|---|---|---|
| `tests/e2e/auth.spec.ts` | Bilingual login/register/forgot-password forms, label association, client & server validation, guest redirects across 12 protected routes (EN + AR), optional customer sign-in/sign-out session cycle | Public checks run with zero setup; signed-in cycle requires `E2E_CUSTOMER_*` |
| `tests/e2e/provider-discovery.spec.ts` | Homepage hero/search/CTAs (EN + AR), search form navigation, `/search` empty & query states, `/providers` directory, `/categories`, provider profile & contact card, safe `tel:`/`wa.me`/`mailto:` format validation, unknown provider not-found UI + `noindex` | Public checks run out of the box; profile-opening checks require ≥1 published provider in Supabase |
| `tests/e2e/service-details.spec.ts` | `/services` directory, service detail page, provider identity + request CTA, safe contact link formatting, guest request-to-login redirect, unknown/malformed service ID resilience (`Page Not Found` + `noindex`) | Directory & resilience checks run out of the box; detail checks require ≥1 published service |
| `tests/e2e/service-requests.spec.ts` | Guest access protection on customer/provider request pages, customer request list & not-found state, form validation, and the **full 10-step core journey** (customer requests → provider accepts/starts/completes → customer notification bell → customer submits review) | Access checks run out of the box; read checks need `E2E_CUSTOMER_*`; full lifecycle needs `E2E_CUSTOMER_*`, `E2E_PROVIDER_*`, `E2E_SERVICE_ID`, and `E2E_ALLOW_WRITES=1` |
| `tests/e2e/provider-dashboard.spec.ts` | Guest protection across all 7 provider routes; authenticated checks for provider dashboard (EN + AR RTL), incoming requests, portfolio, services, add-service CTA, and provider profile editor | Access checks run out of the box; workspace checks require `E2E_PROVIDER_*` |
| `tests/e2e/customer-dashboard.spec.ts` | Guest protection across customer/account/profile routes; authenticated checks for customer dashboard (EN + AR RTL), requests list, and labelled profile-edit form | Access checks run out of the box; workspace checks require `E2E_CUSTOMER_*` |
| `tests/e2e/notifications.spec.ts` | Bell hidden for guests; authenticated customer/provider notification bell visibility, keyboard activation (`Enter` / `Escape`), and localized Arabic `aria-label` (`فتح الإشعارات`) | Guest check runs out of the box; bell interaction requires `E2E_CUSTOMER_*` / `E2E_PROVIDER_*` |
| `tests/e2e/admin-access.spec.ts` | Guest redirects (EN + AR + `next` query preservation), non-admin customer denial (`error=admin_access_denied`) on `/admin`, `/admin/dashboard`, `/admin/users`, `/admin/users/[id]`, `/admin/categories`, and authenticated admin access | Guest checks run out of the box; denial checks require `E2E_CUSTOMER_*`; admin checks require `E2E_ADMIN_*` |
| `tests/e2e/accessibility-responsive.spec.ts` | Zero horizontal overflow across 5 public routes × 2 locales (`en`/`ar`), `lang`/`dir` attributes, `/` locale redirect, keyboard `Tab` focus visibility, accessible names on searchbox & icon buttons, `img[alt]`, `prefers-reduced-motion: reduce` immediate visibility (`opacity > 0.99`), localized EN & AR 404 pages, unsupported locale handling | Fully self-contained (zero credentials required) |
| `tests/e2e/security.spec.ts` | Baseline HTTP security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, no `X-Powered-By`), client HTML/JS bundle scan proving no `SUPABASE_SERVICE_ROLE_KEY`, `sb_secret_`, or `service_role` JWT reaches the browser, `/.env*` 404 protection, open-redirect resistance | Fully self-contained (zero credentials required) |

---

## 3. Running Authenticated & Full Core-Journey Tests

Create a git-ignored `.env.e2e` file in the repository root using **dedicated
staging/test accounts** (never production users):

```dotenv
E2E_CUSTOMER_EMAIL=e2e-customer@example.com
E2E_CUSTOMER_PASSWORD=StrongTestPassword123
E2E_PROVIDER_EMAIL=e2e-provider@example.com
E2E_PROVIDER_PASSWORD=StrongTestPassword123
E2E_ADMIN_EMAIL=e2e-admin@example.com
E2E_ADMIN_PASSWORD=StrongTestPassword123

# Published service UUID owned by the E2E provider account
E2E_SERVICE_ID=00000000-0000-0000-0000-000000000000

# Required to run the data-mutating request + review lifecycle test
E2E_ALLOW_WRITES=1
```

Then run:

```bash
npm run build
npm run test:e2e
```

### Opt-In Skipping Policy

If any required credential or published test record is absent, Playwright calls
`test.skip(...)` with an explicit reason stating that the flow was **not
executed**. Never treat skipped tests as passing coverage for release sign-off.

---

## 4. Core User Journey Coverage Matrix

| # | Core Flow Step | Automated Spec |
|---|---|---|
| 1 | Visitor opens the homepage (`/ar` & `/en`) | `provider-discovery.spec.ts`, `accessibility-responsive.spec.ts` |
| 2 | Visitor searches for providers or services | `provider-discovery.spec.ts` |
| 3 | Visitor opens a provider profile | `provider-discovery.spec.ts` *(requires published provider)* |
| 4 | Visitor opens a service details page | `service-details.spec.ts` *(requires published service)* |
| 5 | Customer registers or logs in | `auth.spec.ts` *(validation always; sign-in requires `E2E_CUSTOMER_*`)* |
| 6 | Customer submits a service request | `service-requests.spec.ts` *(requires `E2E_ALLOW_WRITES=1`)* |
| 7 | Provider receives the request | `service-requests.spec.ts` *(requires `E2E_ALLOW_WRITES=1`)* |
| 8 | Provider updates request status (`accepted → in_progress → completed`) | `service-requests.spec.ts` *(requires `E2E_ALLOW_WRITES=1`)* |
| 9 | Customer receives a notification | `service-requests.spec.ts`, `notifications.spec.ts` |
| 10 | Customer reviews the completed service | `service-requests.spec.ts` *(requires `E2E_ALLOW_WRITES=1`)* |

---

## 5. Latest Recorded Verification Run

Verified against the compiled production build (`next start`) on **2026-11-21**:

- **TypeScript (`npm run typecheck`)**: Passed (`tsc --noEmit`, 0 errors).
- **ESLint (`npm run lint`)**: Passed (`eslint`, 0 errors, 0 warnings).
- **Production Build (`npm run build`)**: Passed (`next build`, compiled cleanly and generated all `58/58` static pages, including `/[locale]/[...rest]`).
- **Playwright E2E (`PLAYWRIGHT_CHANNEL=chrome npx playwright test --reporter=list`)**:
  - **149 passed**, **61 skipped**, **0 failed** across `desktop-chromium` and `mobile-chromium` (`210` total tests, `3.5m`).
  - **Executed & passed (149)**: Public discovery, search navigation, bilingual RTL/LTR rendering, mobile & desktop zero-overflow layouts, keyboard focus & accessible naming, `prefers-reduced-motion: reduce` immediate visibility, localized English & Arabic 404 pages, authentication form validation, guest route protection across customer/provider/admin paths, baseline HTTP security headers, browser bundle secret scanning, `/.env*` 404 verification, and open-redirect protection.
  - **Skipped / NOT executed (61)**: Authenticated customer/provider/admin workspace specs and the write-enabled 10-step request/review lifecycle (`E2E_CUSTOMER_*`, `E2E_PROVIDER_*`, `E2E_ADMIN_*`, `E2E_SERVICE_ID`, `E2E_ALLOW_WRITES=1` not configured), plus provider-profile and service-detail opening checks (no published providers or services currently exist in the connected Supabase project), and the desktop-only `Tab` keyboard check on the mobile project. Run the full suite with staging credentials before production release.
