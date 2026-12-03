# DALILAK — WORK PACKAGE 03 ENGINEERING & SECURITY REPORT
## Secure Provider Favorites & Personal Saved List

> **Document:** `DALILAK_WP03_PROVIDER_FAVORITES_REPORT.md`  
> **Date:** `2026-12-03`  
> **Repository / Base Commit:** `Dalilak` (`main`, `HEAD = 5935d10` + uncommitted `WP-01`, `WP-02`, and `WP-03` working tree — zero unauthorized commits, pushes, deploys, or production migrations executed)  
> **New SQL Migration:** `supabase/migrations/20261203000051_wp03_provider_favorites.sql` (strictly additive after `050`; zero edits to `001`–`050`)  
> **Overall Verification Verdict:** **`PARTIAL PASS`** — **100% of code, schema, RLS, idempotent Server Actions, batched zero-N+1 queries, UI integration across all provider surfaces, `/[locale]/customer/favorites` protected page, navigation, AR/EN i18n, TypeScript Strict, ESLint, 262/262 Unit Tests, clean Production Build (`95/95` static pages), and 104/104 Read-Only Playwright E2E tests PASSED.** Live multi-identity PostgreSQL execution (`scripts/verify-wp03-favorites-rls.sql`) and opt-in authenticated E2E writes are **PENDING explicit user authorization** to apply Migration `051` on an isolated staging/branch database (never mutating Production without authorization).

---

## 1. Feature Scope & Pre-Implementation Audit

Before writing any code, the entire repository (`src/features/providers/`, `src/features/search/`, `src/features/categories/`, `src/features/home/`, `src/features/customer-dashboard/`, `src/components/navigation/`, `src/components/layouts/`, `supabase/migrations/`) was audited:

- **No Duplicate Favorites System:** Confirmed zero existing favorites tables or features existed in Postgres or `src/features/` (only an unused placeholder string `ROUTES.customer.favorites = "/account/favorites"` in `src/lib/constants/index.ts`, now aligned cleanly to `"/customer/favorites"` matching `/customer/dashboard` and `/customer/requests`).
- **Strict Scope Discipline:** Limited exclusively to **service provider favorites** (`provider_profiles`). Individual services (`ServiceCard`) and categories receive **zero** heart buttons.
- **Dual-Mode Unified Account Support:** Any active authenticated user — including users who also own a provider profile — can save other published providers and access `/[locale]/customer/favorites` under their Customer workspace, while strictly blocked from favoriting their own provider profile.

---

## 2. Database Schema, Relationships & Indexes (`Migration 051`)

File: `supabase/migrations/20261203000051_wp03_provider_favorites.sql`

### 2.1 Minimal Normalized Table (`public.provider_favorites`)

| Column | Type | Constraint / Notes |
| :--- | :--- | :--- |
| `user_id` | `uuid NOT NULL` | `FK → public.profiles(id) ON DELETE CASCADE` |
| `provider_id` | `uuid NOT NULL` | `FK → public.provider_profiles(id) ON DELETE CASCADE` |
| `created_at` | `timestamptz NOT NULL` | `DEFAULT timezone('utc', now())`, always stamped server-side by trigger |

- **Primary Key:** Composite `PRIMARY KEY (user_id, provider_id)` — enforces uniqueness at the storage engine level, prevents duplicates under concurrent requests, and supports instant `(user_id, provider_id)` lookups.
- **Zero Duplicate Profile Data:** Stores only the relationship; current provider display name, avatar, specialization, location, verified badge, availability, and ratings are always queried dynamically from safe public projections (`provider_profiles`, `public_profiles`, `reviews`).
- **Referential Cleanup:** `ON DELETE CASCADE` on both FKs automatically cleans up saved rows when a user account or provider profile is permanently deleted.

### 2.2 Indexes

1. **`idx_provider_favorites_user_created`** on `(user_id, created_at DESC, provider_id)` — O(log N) chronological pagination on `/[locale]/customer/favorites`.
2. **`idx_provider_favorites_provider_id`** on `(provider_id)` — FK maintenance index for `ON DELETE CASCADE` when a provider profile is deleted.

---

## 3. Row-Level Security & Privacy Matrix

RLS is enabled on `public.provider_favorites`, with `REVOKE ALL FROM PUBLIC, anon;` and `REVOKE UPDATE, TRUNCATE FROM authenticated;`. Only `SELECT, INSERT, DELETE` are granted to `authenticated`.

| Actor / Scenario | `SELECT` | `INSERT` | `UPDATE` | `DELETE` |
| :--- | :---: | :---: | :---: | :---: |
| **Active Owner (`user_id = auth.uid()`)** | Own rows only | Published, active, non-own provider only | **BLOCKED** (Revoked + Trigger) | Own rows (including now-unavailable providers) |
| **Another Authenticated User (IDOR)** | **BLOCKED** (`0 rows`) | **BLOCKED** (RLS + Trigger) | **BLOCKED** | **BLOCKED** (`0 rows`) |
| **Provider checking who saved them** | **BLOCKED** (`0 rows`) | N/A | **BLOCKED** | **BLOCKED** |
| **Admin / Super Admin (non-owner)** | **BLOCKED** (`0 rows` — zero blanket read bypass) | **BLOCKED** | **BLOCKED** | **BLOCKED** |
| **Guest (`anon`)** | **BLOCKED** (`REVOKE ALL`) | **BLOCKED** | **BLOCKED** | **BLOCKED** |
| **Suspended / Inactive User** | **BLOCKED** (`is_account_active = false`) | **BLOCKED** | **BLOCKED** | **BLOCKED** |
| **Self-Favoriting Own Published Profile** | N/A | **BLOCKED** (`pp.user_id <> auth.uid()`) | N/A | N/A |
| **Unpublished / Suspended Target Provider** | N/A | **BLOCKED** (`pp.is_published = true AND app_private.is_account_active(pp.user_id)`) | N/A | Allowed if previously saved |

- **Zero Provider Notifications:** No trigger or Server Action notifies providers when saved or removed.
- **Defense-in-Depth Trigger (`trg_provider_favorites_guard_integrity`):** Blocks `UPDATE`, prevents `user_id` spoofing, enforces server UTC `created_at`, and caps each user at `500` saved providers while preserving idempotent `ON CONFLICT DO NOTHING` retries even at the cap.

---

## 4. Server Actions, Batched Queries & Unavailable Provider Resilience

### 4.1 Explicit Idempotent Server Operations (`src/features/favorites/actions.ts`)
- **`addProviderFavoriteAction(providerId, locale)`**:
  - Uses normal session-bound RLS client (`createSupabaseServerClient`) — **zero `service_role`**.
  - Zod UUID validation + `resolveActiveMutationUser` + distributed Upstash/memory rate limiting (`15/10s`, `60/60s`).
  - Explicit idempotent `.upsert({ user_id: user.id, provider_id }, { onConflict: "user_id,provider_id", ignoreDuplicates: true })` (never blind toggle; double-clicks or retries never flip state unintentionally or produce duplicates).
- **`removeProviderFavoriteAction(providerId, locale)`**:
  - Explicit idempotent `.delete().eq("user_id", user.id).eq("provider_id", providerId)`.
  - Succeeds cleanly even if the provider became unpublished/suspended or was already removed.
- **`getUserProviderFavoritesAction(params, locale)`**:
  - Authenticated reload helper for client error recovery.

### 4.2 Zero-N+1 Queries & Privacy-Safe Hydration (`src/features/favorites/queries.ts`)
- **`getFavoriteProviderIds(providerIds)`**:
  - Reuses per-request `React.cache()` auth context (`getAuthenticatedAccountContext()`).
  - For guests: returns empty immediately with **zero database queries**.
  - For authenticated users: executes **one** batched `SELECT provider_id ... WHERE user_id = ? AND provider_id IN (...)` (bounded to max `60` validated UUIDs) strictly for the current page's displayed providers.
- **`getUserProviderFavorites({ page, pageSize })`**:
  - Step 1: Paginated query on `public.provider_favorites` (`created_at DESC`, `pageSize = 12`) via the user's RLS session client.
  - Step 2: Hydrates those page provider IDs strictly via the **public anon RLS client (`createSupabasePublicClient()`)** (`is_published = true` + active-account restrictive anon policy) along with batched `public_profiles` avatars, cached categories, and visible `reviews` averages.
  - **Privacy Guarantee for Unavailable Providers:** Any saved `provider_id` that became unpublished or suspended is absent from the public anon query (even if the viewer is an admin!) and reconciles cleanly into `{ kind: "unavailable", providerId, savedAt }` — revealing **zero** private provider fields while rendering a clean removable placeholder card without breaking other saved items. Published providers whose `is_available = false` remain distinguishable via `ProviderCard`'s existing availability badge.

---

## 5. UI Surfaces, Guest Flow & Navigation Integration

- **Unified Component:** [provider-favorite-button.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/favorites/components/provider-favorite-button.tsx) (`variant="icon"` for cards; `variant="button"` for Public Provider Profile header):
  - Empty outline heart (unsaved) ↔ filled rose heart (saved), WCAG accessible labels naming the provider, keyboard navigable, `aria-pressed` & `aria-busy`, in-flight lock preventing concurrent double submits, safe optimistic UI with guaranteed rollback + `role="alert"` feedback on failure, hidden on own provider profile, and immediate state reset when `currentUserId` / `isAuthenticated` changes.
- **Guest Flow:** Clicking the heart redirects to `/login?reason=favorite_provider&next=<sanitizedInternalPath>` via `buildFavoriteLoginRedirectHref` + `sanitizeRedirectPath` (blocking Open Redirects like `https://...`, `//...`, `\\...`, `javascript:...`, and `/login` loops), showing a clear contextual sign-in banner in [login-form.tsx](file:///c:/Users/Mohanad/OneDrive/Desktop/DALILAK_WEB/src/features/authentication/components/login-form.tsx).
- **Wired Across All Provider Surfaces (and ZERO Service Cards):**
  1. Providers Directory (`/[locale]/providers` → `ProviderCard`)
  2. Unified Search Provider Results (`/[locale]/search` → `ProviderSearchCard`)
  3. Public Provider Profile (`/[locale]/providers/[slug]` → `PublicProviderProfile` header action bar)
  4. Homepage Featured Providers (`/[locale]` → `FeaturedProviders` → `ProviderCard`)
  5. Category Detail Providers (`/[locale]/categories/[slug]` → `CategoryDetailView`)
  6. Protected Favorites Page (`/[locale]/customer/favorites` → reuses `ProviderCard` + `UnavailableFavoriteCard` + `PaginationNav` + `FavoritesLoadingSkeleton`)
- **Navigation Integration:** Added `Favorites` link (`ROUTES.customer.favorites = "/customer/favorites"`) to `UserMenu`, `DashboardSidebar`, `MobileNavigationDrawer`, and `CustomerDashboard` `QuickActions`.

---

## 6. Caching Strategy, Performance & Storage Impact

- **Strict Cache Isolation (Zero Cross-Account Bleed):**
  - Shared `unstable_cache` functions (`getHomeLandingDataAction`, `getPublishedProvidersDirectory`, `getActiveCategoryDetailBySlug`) remain **100% public and untouched** — zero personal favorite IDs ever enter shared cache!
  - Personal favorite IDs are fetched dynamically per request via ONE batched `IN (...)` query outside `unstable_cache` (and skipped with `0` DB queries for guests).
  - Revalidating mutations calls `revalidatePath("/ar/customer/favorites")` and `revalidatePath("/en/customer/favorites")` only.
  - No Supabase Realtime subscription is opened for favorites (zero unnecessary WebSocket overhead).
- **Performance & Bundle Impact:**
  - `GET /customer/favorites`: `9.03 kB` route JS (`205 kB` First Load JS), `0` N+1 queries.
  - Storage footprint: `~40 bytes/row` (`2 × uuid + timestamptz`), capped at `500` rows/user.

---

## 7. Executed Quality Gate & 20-Scenario Verification Matrix

### 7.1 Executed Commands

| Check | Result | Details |
| :--- | :---: | :--- |
| `npm run typecheck` | **PASS** | `0` errors (TypeScript Strict) |
| `npm run lint` | **PASS** | `0` errors, `0` warnings (including architectural import rules) |
| `npm run test:unit` | **PASS** | **`262 / 262`** passed across `70` suites (`0` failed, `0` skipped) — covers WP-01, WP-02, WP-03, RBAC, AI, payments, and security |
| Clean `npm run build` | **PASS** | Clean `.next` build — `95/95` static pages (including `/ar/customer/favorites` and `/en/customer/favorites`) + all dynamic/API routes |
| Playwright E2E Read-Only (`PLAYWRIGHT_PORT=3013`, `E2E_ALLOW_WRITES=0`, `msedge`) | **PASS** | **`104 passed, 12 skipped (opt-in auth/write), 0 failed`** across Desktop + Mobile (`favorites`, `auth`, `provider-discovery`, `customer-dashboard`, `service-details`, `security`) |
| `scripts/verify-wp03-favorites-rls.sql` on Staging/Branch DB | **NOT EXECUTED (BLOCKED BY POLICY)** | Awaits explicit authorization to apply Migration `051` on an isolated staging/branch database (Production DB was NOT modified) |

### 7.2 20-Scenario Coverage Summary (Honest Distinction)

- **Automated Unit / Static / Read-Only E2E Verified (`PASS`):** Scenarios `#3` (idempotent dedup), `#4` (concurrency lock), `#8` (guest blocked + safe login redirect + Open-Redirect blocked), `#14` (unavailable provider reconciliation with zero private field leakage + partial failure resilience), `#16` (zero shared `unstable_cache` + account-switch state clearing), `#17` (batched zero-N+1 lookup capped at 60 IDs), `#18` (optimistic rollback + error alert on network/server failure), `#19` (mobile + desktop RTL/LTR + 100% AR/EN i18n parity), `#20` (104/104 Playwright regression passed across auth, discovery, search, dashboard, services, security; zero hearts on `ServiceCard`), plus static SQL/RLS audit of `#1`, `#2`, `#9`, `#10`, `#11`, `#12`, `#13`, `#15`.
- **Live Multi-Identity DB / Authenticated Browser Write Verification (`PENDING MIGRATION 051 AUTHORIZATION`):** Live execution of `scripts/verify-wp03-favorites-rls.sql` (2+ distinct authenticated user identities + provider + admin + suspended + anon inside `BEGIN ... ROLLBACK`) and authenticated `favorites.spec.ts` (`#1`, `#2`, `#5`, `#6`, `#7`, `#9`–`#13`, `#15`) once Migration `051` is applied on staging/branch DB.

---

## 8. Created & Modified Files Inventory

### Created Files
- `supabase/migrations/20261203000051_wp03_provider_favorites.sql`
- `src/features/favorites/constants.ts`
- `src/features/favorites/types.ts`
- `src/features/favorites/schemas.ts`
- `src/features/favorites/queries.ts`
- `src/features/favorites/actions.ts`
- `src/features/favorites/index.ts`
- `src/features/favorites/components/provider-favorite-button.tsx`
- `src/features/favorites/components/customer-favorites-view.tsx`
- `src/features/favorites/components/favorites-loading-skeleton.tsx`
- `src/app/[locale]/customer/favorites/page.tsx`
- `src/app/[locale]/customer/favorites/loading.tsx`
- `tests/unit/wp03-provider-favorites.test.ts`
- `tests/e2e/favorites.spec.ts`
- `scripts/verify-wp03-favorites-rls.sql`
- `DALILAK_WP03_PROVIDER_FAVORITES_REPORT.md`

### Modified Files
- `src/types/database.ts`, `src/types/index.ts`
- `src/lib/constants/index.ts`, `src/lib/supabase/middleware.ts`, `src/lib/i18n/messages.ts`
- `src/features/authentication/components/login-form.tsx`
- `src/features/providers/components/provider-card.tsx`, `public-providers-directory.tsx`, `public-provider-profile.tsx`
- `src/features/search/components/provider-search-card.tsx`, `unified-search-view.tsx`
- `src/features/categories/components/category-detail-view.tsx`
- `src/features/home/components/featured-providers.tsx`
- `src/app/[locale]/page.tsx`, `src/app/[locale]/(public)/providers/page.tsx`, `providers/[slug]/page.tsx`, `search/page.tsx`, `categories/[slug]/page.tsx`
- `src/components/navigation/user-menu.tsx`, `mobile-navigation-drawer.tsx`, `src/components/layouts/dashboard-sidebar.tsx`, `src/features/customer-dashboard/components/quick-actions.tsx`
- `messages/ar.json`, `messages/en.json`
- `DALILAK_COMPLETE_PROJECT_DOSSIER.md`

---

## 9. Remaining Items & Next Authorized Steps

1. Apply sequential migrations `049`, `050`, and `051` to a staging/branch database (or Production once authorized).
2. Execute `scripts/verify-wp03-favorites-rls.sql` (inside `BEGIN ... ROLLBACK`) to confirm multi-identity RLS enforcement live on Postgres.
3. Run `E2E_ALLOW_WRITES=1 npx playwright test tests/e2e/favorites.spec.ts` with staging customer credentials to verify cross-reload & cross-device persistence end-to-end.
4. Commit, push, and deploy to Vercel once approved.
