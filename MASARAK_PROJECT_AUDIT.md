# MASARAK (MASARIK) — Complete Technical & Product Audit Report (T-001 through T-029)

- **Audit Date:** 2026-11-21
- **Project Root:** `c:\Users\Mohanad\OneDrive\Desktop\MASARIK`
- **Codebase Size Audited:** `303` source files under `src/` (`56,864` lines of TypeScript/TSX/CSS), `18` SQL migration files under `supabase/migrations/`, `11` Playwright E2E test files under `tests/e2e/`, and `11` documentation files under `docs/`.
- **Audit Scope:** Strictly read-only technical, architectural, database, security, UI/UX, and product audit of the actual implemented application. No application code, dependencies, database state, or deployment settings were modified during this audit.

---

## 1. Project Overview

### 1.1 Actual Purpose and Current Scope
**Masarak** (spelled `MASARIK` / `مسارك` in the codebase and UI) is a bilingual (**Arabic RTL `/ar`** default and **English LTR `/en`**) digital services and skills marketplace built for the local market in **Yemen** (seeded with 10 Yemeni cities and 16 districts across Sana'a, Aden, Taiz, Hadhramaut/Mukalla, Ibb, Hodeidah, Marib, Dhamar, Amran, and Shabwah/Ataq, defaulting to Yemeni Rial `YER`).

It connects **service seekers (customers)**—such as students, parents, graduates, and businesses—with **independent service providers** across five seeded marketplace categories:
1. **Educational Services (`educational-services`)**: Private tutoring, academic teaching, educational courses, academic support.
2. **Technical Services (`technical-services`)**: Mobile app development, website development, UI/UX design, data analysis, technical consulting.
3. **Academic Services (`academic-services`)**: Graduation project guidance, academic consulting, project review, research guidance.
4. **Creative Services (`creative-services`)**: Graphic design, video editing, photography, content writing.
5. **Professional Services (`professional-services`)**: Translation, accounting, data preparation, other professional services.

### 1.2 Main User Types and Their Permissions
A foundational business rule enforced throughout the database (`auth.users` → `public.profiles` 1:1, with optional 1:1 `public.provider_profiles`) is the **Unified Account Identity**: a single registered account can act as **both** a Customer and a Service Provider without creating separate credentials.

| User Type | Identity / DB Representation | Actual Permissions Enforced in Code & RLS |
|---|---|---|
| **Guest (Unauthenticated Visitor)** | No Supabase session cookie | Can browse `/[locale]` (homepage), `/search`, `/categories`, `/categories/[slug]`, `/providers`, `/providers/[slug]`, `/services`, `/services/[id]`, `/design-system`, and auth screens (`/login`, `/register`, `/forgot-password`, `/reset-password`). Blocked from all `/account`, `/customer/*`, `/profile/*`, `/workspace/*`, `/provider/*`, and `/admin/*` routes by `src/middleware.ts`. Cannot read private phone/email fields on `public.profiles` or private files in `provider-documents`. |
| **Customer (Service Seeker)** | Authenticated user (`auth.users` + `public.profiles` with `role = 'user'`, `is_active = true`, `account_status = 'active'`) | Every registered account starts as a customer. Can view/edit personal profile (`/profile`, `/profile/edit`), upload avatar (`avatars` bucket), control contact visibility (`is_phone_visible`, `is_email_visible`), submit service requests (`/customer/requests/new?serviceId=...`) to active published services of other providers (self-requests blocked by DB trigger & server action), view own requests (`/customer/requests`, `/customer/requests/[id]`), cancel own `pending` requests, view in-app notifications, and (at the server-action/RLS level) create/update/delete reviews for `completed` requests. |
| **Service Provider (Specialist)** | Any authenticated active user who creates a row in `public.provider_profiles` via `/workspace/profile` | Retains all Customer capabilities. Can create/update provider profile (`display_name`, `slug`, bilingual headline/bio, primary category, specialization, up to 25 skills, years of experience, city/area, delivery preference), toggle `is_available` and `is_published` (publishing requires 100% profile completeness), upload qualifications with private supporting PDF/image documents (`provider-documents` bucket), create/edit/publish/deactivate/delete services (`/provider/services/*` + `service-images` bucket), manage portfolio items (`/provider/portfolio` + `portfolio` bucket), and manage incoming service requests (`/provider/requests/*`) through the state machine (`pending → accepted / rejected`, `accepted → in_progress`, `in_progress → completed`). |
| **Moderator** | `public.profiles.role = 'moderator'` | Defined in DB enum `public.platform_role` (`'user' \| 'moderator' \| 'admin'`) and RLS helper `public.is_moderator_or_admin()` (grants read/update oversight on `profiles`, `provider_profiles`, `services`, `qualifications`, and `provider-documents`). **However, no dedicated Moderator UI exists**; `/admin/*` middleware (`src/proxy.ts`) and `requireAdminAccess()` in `src/features/admin/lib/admin-permissions.ts` strictly require `admin` role and reject `moderator`. |
| **Administrator** | `public.profiles.role = 'admin'` OR active row in `public.admin_roles` | Can access `/admin`, `/admin/dashboard`, `/admin/users`, `/admin/users/[id]`, and `/admin/categories`. Can inspect platform metrics, list/search/filter all user & provider accounts, suspend or reactivate non-admin accounts with audit logging (`public.admin_audit_logs`), and create/edit/activate/deactivate/delete/reassign categories and subcategories. Cannot suspend their own account or other administrators. |
| **Suspended User** | `is_active = false` or `account_status = 'suspended'` | Immediately signed out and redirected to `/[locale]/login?error=account_deactivated` by `src/lib/supabase/middleware.ts`; blocked by restrictive RLS policies and triggers (`025_user_account_status.sql`) from mutating profiles, services, portfolio items, qualifications, requests, or reviews. |

### 1.3 End-to-End Journeys & How the Three Experiences Connect
1. **Customer Journey:** Lands on `/[locale]` → searches via hero `SearchSection` or browses `/categories` / `/providers` / `/services` → inspects `/providers/[slug]` and `/services/[id]` → signs in or registers → clicks **Request This Service** (`RequestServiceButton` → `/customer/requests/new?serviceId=...`) → submits description, delivery mode, and location → tracks status timeline and counterparty contact card on `/customer/requests/[id]` and `/customer/dashboard` → receives database-triggered notifications in the header `NotificationBell`.
2. **Service Provider Journey:** Uses the same account → opens `/workspace` or `/provider/dashboard` → completes provider profile & uploads qualification documents at `/workspace/profile` → publishes profile → creates and publishes services at `/provider/services/new` → adds portfolio showcase items at `/provider/portfolio` → receives `request_received` notifications → opens `/provider/requests/[id]` → transitions request `pending → accepted → in_progress → completed` (unlocking customer contact details once `accepted`, if shared by the customer).
3. **Admin Journey:** Signs in with an admin-promoted account → validated by `src/proxy.ts` edge guard and `requireAdminAccess()` server guard → monitors real database counts on `/admin/dashboard` → curates the taxonomy (`/admin/categories`) that powers provider onboarding, service creation, and search filters → audits and suspends/reactivates user/provider accounts at `/admin/users` and `/admin/users/[id]`.
4. **How They Connect:**
   - **Admin → Provider & Customer:** Admin-managed `categories` and `subcategories` populate the forms in `/workspace/profile` and `/provider/services/new` and the filters in `/search`, `/providers`, and `/services`. Admin account suspension (`profiles.account_status = 'suspended'`) immediately hides a provider's profile and services from public discovery queries and blocks both customer and provider mutations.
   - **Provider → Customer:** Published `provider_profiles`, `services`, `portfolio_items`, and `qualifications` feed the homepage, unified search (`/search`), and public detail pages.
   - **Customer ↔ Provider:** `service_requests` links `customer_id` (`profiles.id`), `provider_id` (`provider_profiles.id`), and `service_id` (`services.id`). Status transitions write immutable audit rows to `request_status_history` and fire PostgreSQL trigger `trg_service_requests_notify` (`handle_service_request_notification`) to insert bilingual notifications into `public.notifications` for the counterparty.

### 1.4 Implemented vs. Planned / Incomplete Features

| Status | Features |
|---|---|
| **Fully Implemented & Wired** | Bilingual routing & RTL/LTR (`/ar`, `/en`), Warm Earth design system + dark mode, Supabase SSR auth (register, login, logout, forgot/reset password, PKCE/OTP callback), personal profile + avatar upload + contact privacy flags, provider profile + qualifications (`provider-documents` upload) + publication completeness gate, services CRUD + cover image upload, portfolio CRUD + image upload, unified search + advanced filters + sorting + URL state, public provider & service detail pages, privacy-gated contact links (`tel:`, `wa.me`, `mailto:`), service request creation + status state machine + status history timeline, DB-triggered in-app notifications + header dropdown, customer dashboard, provider dashboard, admin overview dashboard, admin user management (suspend/reactivate + audit log), admin categories & subcategories management (with service reassignment before deletion), Playwright E2E suite. |
| **Implemented in Code & DB but NOT Wired into Active UI (Disconnected)** | **Customer Review Submission / Editing / Deletion UI & Modern Portfolio Grid:** `src/features/reviews/*` (`ReviewForm`, `ReviewList`, `ReviewCard`, `ReviewSummary`, `createReviewAction`, `updateReviewAction`, `deleteReviewAction`), `src/features/providers/components/provider-reviews.tsx` (`ProviderReviews` with the *"Write a Review"* modal), and `src/features/providers/components/provider-portfolio.tsx` (`ProviderPortfolio`) exist as complete components, **but are never imported by `public-provider-profile.tsx`, `request-details.tsx`, or any page in `src/app/`**. `public-provider-profile.tsx` renders its own read-only inline portfolio and review cards with no button to submit a review. |
| **Implemented in Code & Migrations but Missing on Connected Remote Supabase DB** | **Migrations `024` / `20261110000024_admin_roles.sql` and `025_user_account_status.sql`:** Live verification against the configured Supabase instance confirmed that tables `locations` (26 rows), `categories` (5 rows), `subcategories` (21 rows), `profiles`, `provider_profiles`, `services`, `qualifications`, `portfolio_items`, `reviews`, `service_requests`, `request_status_history`, and `notifications` exist, **but `public.admin_roles` and `public.admin_audit_logs` return HTTP 404 (`PGRST205: Could not find the table in the schema cache`)** because migrations 024 and 025 have not been applied to that remote project yet. |
| **Planned in Roadmap/Navigation/Constants but Not Implemented** | 1. **Favorites (`/account/favorites`)**: Listed in `docs/PROJECT_CONTEXT.md` and `ROUTES.customer.favorites` (`src/lib/constants/index.ts:43`), no table or page exists.<br>2. **Standalone Provider Reviews Workspace (`/workspace/reviews`)**: Listed in `ROUTES.provider.reviews` (`src/lib/constants/index.ts:58`), no page exists.<br>3. **Admin Provider Verification Approval UI**: `provider_profiles.verification_status` and `qualifications.verification_status` exist in DB, and `/admin/dashboard` shows a *"Future Admin Modules — Upcoming"* card for Provider Verification, Services Catalog Moderation, Dispute & Order Oversight, Reviews Moderation, and Platform Settings (`src/features/admin/components/admin-overview.tsx:266-352`). None of those 5 admin sub-modules have pages or actions.<br>4. **Reports & Moderation**: Mentioned in `docs/PROJECT_CONTEXT.md`, not implemented. |

---

## 2. Complete Pages and Routes Inventory

Every page lives under `src/app/[locale]/...` and is served under both `/ar/...` (default locale) and `/en/...`. In addition, the root `src/app/not-found.tsx` and catch-all `src/app/[locale]/[...rest]/page.tsx` handle unmatched routes, and `src/app/[locale]/(auth)/auth/callback/route.ts` is an HTTP `GET` Route Handler.

In total, the application defines **26 unique page routes (`page.tsx`)**, **1 HTTP Route Handler (`route.ts`)**, **10 layout files (`layout.tsx`)**, **2 not-found boundaries (`not-found.tsx`)**, **4 loading skeletons (`loading.tsx`)**, and **4 error boundaries (`error.tsx`)** (generating **58 static/SSR route outputs** across `/ar` and `/en` during `npm run build`).

### A. Public Pages (12 Routes + 1 Route Handler)

| # | Page Name | Exact Route URL | Source File Path | Main Purpose | Main Components | Main Actions Available | Allowed Roles | Status | Data Source |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Homepage / Public Landing Page** | `/[locale]` (`/ar`, `/en`) | `src/app/[locale]/page.tsx` | Main marketplace entry point introducing value proposition, scoped search, active categories, featured published providers, how-it-works flow, and onboarding CTAs. | `PublicLayout`, `HeroSection`, `SearchSection`, `CategorySection`, `FeaturedProviders`, `HowItWorks`, `CallToAction` | Search by scope (`all`/`services`/`providers`) or suggestion chip; navigate to `/services`, `/categories/[slug]`, `/providers/[slug]`, `/workspace`, `/register`. | All (Public) | **Complete** | **Real DB** (`getHomeLandingDataAction` queries `categories`, `subcategories`, `provider_profiles`, `public_profiles`, `reviews`, plus `getAuthenticatedAccountContext`). |
| 2 | **Unified Search & Discovery** | `/[locale]/search` | `src/app/[locale]/(public)/search/page.tsx` (`loading.tsx`, `error.tsx`) | Unified keyword search and multi-criteria filtering across both published services and published providers. | `UnifiedSearchView`, `SearchBar`, `SearchFilterPanel`, `SearchFilterDrawer`, `SearchActiveFiltersBar`, `SearchSortDropdown`, `ServiceCard`, `ProviderSearchCard`, `SearchEmptyState`, `Pagination` | Full-text query (`q`), scope tab (`all`/`services`/`providers`), category/subcategory, city, area, delivery mode, pricing model, min/max price, min experience, min rating, verified-only toggle, sort, pagination. | All (Public) | **Complete** | **Real DB** (`executeMarketplaceSearch`, `getSearchFilterOptions` querying `services`, `provider_profiles`, `categories`, `subcategories`, `public_profiles`, `reviews`). |
| 3 | **Categories Directory** | `/[locale]/categories` | `src/app/[locale]/(public)/categories/page.tsx` | Browse all active top-level marketplace categories and their active specializations/subcategories with live counts. | `CategoriesDirectory`, `CategoryCard`, `CategoryIcon` | Click category card to open `/categories/[slug]`; click specialization chip to filter `/search`; jump to `/providers` or `/services`. | All (Public) | **Complete** | **Real DB** (`getPublicCategoriesDirectory` querying `categories`, `subcategories`, `provider_profiles`, `services`). |
| 4 | **Category Detail Page** | `/[locale]/categories/[slug]` | `src/app/[locale]/(public)/categories/[slug]/page.tsx` | Dedicated landing page for one category listing its subcategories, matching published providers, and matching published services. | `CategoryDetailView`, `SubcategoryList`, `CategoryIcon` | Filter by subcategory chip (`?subcategory=...`); open matching provider profiles or service detail pages; launch scoped search. | All (Public) | **Complete** | **Real DB** (`getPublicCategoryDetailBySlug` querying `categories`, `subcategories`, `provider_profiles`, `services`, `public_profiles`). Returns 404 if inactive/missing. |
| 5 | **Providers Discovery Directory** | `/[locale]/providers` | `src/app/[locale]/(public)/providers/page.tsx` (`loading.tsx`, `error.tsx`) | Dedicated directory for discovering, filtering, sorting, and paginating published specialist profiles. | `PublicProvidersDirectory`, `ProviderCard`, `ProviderDirectorySkeleton` | Filter by search query (`q`), category, city, delivery preference, min experience, min rating, verified-only, available-only; sort (`featured`, `rating_desc`, `experience_desc`, `newest`); paginate. | All (Public) | **Complete** | **Real DB** (`getPublicProvidersDirectory`, `getProviderCategories` querying `provider_profiles`, `categories`, `public_profiles`, `services`, `reviews`). |
| 6 | **Public Provider Profile Page** | `/[locale]/providers/[slug]` | `src/app/[locale]/(public)/providers/[slug]/page.tsx` (`loading.tsx`, `error.tsx`) | Full public profile of a provider showing bio, skills, experience, services, portfolio, verified qualifications, customer reviews, and privacy-gated contact card. | `PublicProviderProfile`, `ProviderContactActions` (Note: `ProviderPortfolio` and `ProviderReviews` exist in folder but are not imported here) | Copy profile link; click service cards to view/request; initiate service request; use validated public `tel:`, `wa.me`, `mailto:` links if visible; owner sees draft preview banner & edit link. | All for published profiles; Owner/Admin for unpublished draft preview | **Partial** *(Read view complete; interactive `ProviderReviews` "Write a Review" modal is not mounted)* | **Real DB** (`getPublicProviderProfileBySlug` querying `provider_profiles`, `public_profiles`, `profiles`, `categories`, `services`, `qualifications`, `portfolio_items`, `reviews`). |
| 7 | **Public Services Directory** | `/[locale]/services` | `src/app/[locale]/(public)/services/page.tsx` | Browse and filter all active published services across active published providers. | `PublicServicesDirectory`, `ServiceCard` | Filter by keyword (`q`), category, city, delivery type (`in_person`/`remote`/`both`), pricing model; open `/services/[id]`. | All (Public) | **Complete** | **Real DB** (`getPublicServicesDirectory`, `getActiveServiceCategories` querying `services`, `provider_profiles`, `categories`, `subcategories`, `public_profiles`). |
| 8 | **Public Service Details Page** | `/[locale]/services/[id]` | `src/app/[locale]/(public)/services/[id]/page.tsx` (`loading.tsx`, `error.tsx`) | Detailed view of a single service with pricing breakdown, delivery scope, provider summary card, related services, and request/contact actions. | `PublicServiceDetail`, `ServiceContactActions`, `RequestServiceButton`, `ServiceCard`, `CategoryIcon` | Click **Request This Service** (`/customer/requests/new?serviceId=...`); contact provider via validated public `tel:`, `wa.me`, `mailto:`; owner sees **Edit Service** link; browse related services. | All for published services; Owner for draft/inactive preview | **Complete** | **Real DB** (`getPublicServiceDetailById` querying `services`, `provider_profiles`, `public_profiles`, `profiles`, `categories`, `subcategories`, `reviews`). |
| 9 | **Login Page** | `/[locale]/login` | `src/app/[locale]/(auth)/login/page.tsx` | Email and password authentication screen with status banners (`password_updated`, `email_verified`, `session_expired`, `account_deactivated`). | `AuthShell`, `LoginForm`, `PasswordInput` | Submit credentials (`loginAction`); toggle password visibility; follow links to `/forgot-password` or `/register`. | Guest only (authenticated users redirected by middleware to `next` or `/account`) | **Complete** | **Real DB / Auth** (`supabase.auth.signInWithPassword` + `profiles` active check in `loginAction`). |
| 10 | **Register Page** | `/[locale]/register` | `src/app/[locale]/(auth)/register/page.tsx` | Unified account registration for both customers and future providers. | `AuthShell`, `RegisterForm`, `PasswordInput` | Submit full name, email, password, confirm password (`registerAction`); view email confirmation notice or auto-redirect to `/account`. | Guest only (authenticated users redirected to `/account`) | **Complete** | **Real DB / Auth** (`supabase.auth.signUp` → DB trigger `on_auth_user_created` inserts into `public.profiles`). |
| 11 | **Forgot Password Page** | `/[locale]/forgot-password` | `src/app/[locale]/(auth)/forgot-password/page.tsx` | Request a password recovery email link. | `AuthShell`, `ForgotPasswordForm` | Submit email (`forgotPasswordAction` calling `supabase.auth.resetPasswordForEmail` with localized callback redirect). | Guest only | **Complete** | **Real DB / Auth** (`supabase.auth.resetPasswordForEmail`). |
| 12 | **Reset Password Page** | `/[locale]/reset-password` | `src/app/[locale]/(auth)/reset-password/page.tsx` | Set a new password after returning from a password recovery link. | `AuthShell`, `ResetPasswordForm`, `PasswordInput` | Submit new password + confirmation (`updatePasswordAction` calling `supabase.auth.updateUser`). | User with recovery session | **Complete** | **Real DB / Auth** (`supabase.auth.updateUser`). |
| 13 | **Auth Callback Route Handler** | `/[locale]/auth/callback` (`GET`) | `src/app/[locale]/(auth)/auth/callback/route.ts` | Server-side Route Handler exchanging Supabase PKCE `code` or OTP `token_hash` for an SSR cookie session. | N/A (HTTP `GET` Route Handler) | Exchanges `code` (`exchangeCodeForSession`) or `token_hash` + `type` (`verifyOtp`), then redirects to sanitized `next` path or `/login?error=auth_callback_failed`. | All | **Complete** | **Real DB / Auth** (Supabase Auth PKCE / OTP verification). |
| 14 | **Design System Showcase** | `/[locale]/design-system` | `src/app/[locale]/(public)/design-system/page.tsx` | Developer/designer showcase of the Warm Earth color palette, Lemonada typography scale, UI primitives, and motion components. | `DesignSystemShowcase` | Interactive preview of buttons, inputs, dialogs, tabs, badges, alerts, skeletons, and theme toggle. | All (Public) | **Complete** *(Dev/QA showcase page exposed publicly)* | **Static / UI Demo Data**. |
| 15 | **Localized Catch-All 404** | `/[locale]/[...rest]` | `src/app/[locale]/[...rest]/page.tsx` + `src/app/[locale]/not-found.tsx` | Catches any unmatched URL under `/ar/...` or `/en/...` and renders the localized 404 page with HTTP 404. | `LocaleNotFoundPage` | Click **Back to Home** (`/`). | All | **Complete** | **Static i18n**. |

### B. Customer Pages (6 Routes + Header Notification Widget)

| # | Page Name | Exact Route URL | Source File Path | Main Purpose | Main Components | Main Actions Available | Allowed Roles | Status | Data Source |
|---|---|---|---|---|---|---|---|---|---|
| 16 | **Account Overview Workspace (Legacy T-006)** | `/[locale]/account` | `src/app/[locale]/(customer)/account/page.tsx` | Unified account landing page created in T-006 showing identity summary, profile completion, provider status card, and quick navigation. | Inline cards in `AccountPage` wrapped by `(customer)/layout.tsx` (`CustomerLayout`) | Navigate to `/profile`, `/profile/edit`, `/search`, `/providers`, or `/workspace` (activate/manage provider profile). | Authenticated active users | **Complete** *(Overlaps functionally with `/customer/dashboard`)* | **Real DB** (`requireAuthenticatedAccountContext` querying `profiles` and `provider_profiles`). |
| 17 | **Customer Dashboard (T-021)** | `/[locale]/customer/dashboard` | `src/app/[locale]/customer/dashboard/page.tsx` | Primary customer dashboard showing request status counts, recent requests, profile completion progress, and quick actions. | `CustomerDashboard`, `CustomerStats`, `RecentRequests`, `DashboardOverview`, `QuickActions` | Refresh dashboard data (`getCustomerDashboardDataAction`); open recent requests; jump to `/search`, `/providers`, `/customer/requests`, `/profile/edit`, `/workspace/profile`. | Authenticated active users | **Complete** | **Real DB** (`getCustomerDashboardDataAction` querying `profiles` and `service_requests`). |
| 18 | **New Service Request Page** | `/[locale]/customer/requests/new` | `src/app/[locale]/customer/requests/new/page.tsx` | Pre-filled service request creation page for a selected `serviceId` query parameter. | `RequestForm`, `RequestSummary`, `RequestConfirmation` | Choose delivery mode (`in_person`/`remote`), enter location (required for `in_person`/`both`) and project description (10–3000 chars); submit (`createServiceRequestAction`); view confirmation screen. Blocks self-requests and unavailable providers. | Authenticated active users (except the owning provider of the service) | **Complete** | **Real DB** (`getServiceRequestInitData`, `createServiceRequestAction` inserting into `service_requests` and `request_status_history`). |
| 19 | **Customer Service Requests List** | `/[locale]/customer/requests` | `src/app/[locale]/customer/requests/page.tsx` | Lists all service requests submitted by the authenticated customer with status tabs. | `RequestList`, `RequestCard`, `RequestStatusBadge` | Filter requests client-side by status (`all`, `pending`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`); open `/customer/requests/[id]`; browse `/services`. | Authenticated active users | **Complete** | **Real DB** (`getCustomerRequests` querying `service_requests`, `services`, `provider_profiles`, `profiles`). |
| 20 | **Customer Request Details Page** | `/[locale]/customer/requests/[id]` | `src/app/[locale]/customer/requests/[id]/page.tsx` | Full view of a single customer request with service specs, status timeline, provider contact summary, and cancellation action. | `RequestDetails`, `RequestActions`, `RequestContactSummary`, `RequestStatusTimeline`, `RequestStatusBadge` | Cancel request if status is `pending` (`cancelCustomerRequestAction`); view provider profile; contact provider via validated public contact methods; inspect status history timeline. | Authenticated customer who owns the request (`customer_id === user.id`) | **Complete** *(Note: Does not include a "Write a Review" button when status is `completed`)* | **Real DB** (`getCustomerRequestById` querying `service_requests`, `request_status_history`, `services`, `provider_profiles`, `profiles`). |
| 21 | **Personal Profile View** | `/[locale]/profile` | `src/app/[locale]/(customer)/profile/page.tsx` | View personal account profile, completion percentage, contact privacy badges, and provider status summary. | `ProfileView`, `ProfileCompletionCard` | Click **Edit Profile** (`/profile/edit`); click **Manage Provider Profile** or **Activate Provider Profile** (`/workspace`). | Authenticated active users | **Complete** | **Real DB** (`getPersonalProfileViewModel` querying `profiles`, `locations`, `provider_profiles`). |
| 22 | **Personal Profile Edit** | `/[locale]/profile/edit` | `src/app/[locale]/(customer)/profile/edit/page.tsx` | Edit personal profile details, upload/remove avatar, and configure phone/email visibility toggles. | `ProfileEditForm`, `AvatarUploadField`, `ProfileCompletionCard` | Upload/remove avatar (`uploadProfileAvatarAction`, `removeProfileAvatarAction` → `avatars` bucket); update full name, phone, contact email, city, area, bio, preferred locale, `isPhoneVisible`, `isEmailVisible` (`updateUserProfileAction`). | Authenticated active users | **Complete** | **Real DB & Storage** (`profiles`, `locations`, `avatars` storage bucket). |
| — | **Notifications Dropdown (Embedded)** | Header widget on all authenticated layouts (no standalone `/notifications` route) | `src/features/notifications/components/notification-bell.tsx` & `notification-dropdown.tsx` | Real-time/on-open dropdown displaying the user's latest 25 notifications and unread badge count. | `NotificationBell`, `NotificationDropdown`, `NotificationList`, `NotificationItem` | Open popover; mark single notification read (`markNotificationAsReadAction`); mark all read (`markAllNotificationsAsReadAction`); click notification to jump to `/customer/requests/[id]` or `/provider/requests/[id]`. | Authenticated active users | **Complete** *(Embedded dropdown; no standalone full-page route)* | **Real DB** (`getUserNotificationsAction`, `getUnreadNotificationCountAction` querying `notifications`, `service_requests`, `provider_profiles`). |

### C. Provider Pages (9 Routes)

| # | Page Name | Exact Route URL | Source File Path | Main Purpose | Main Components | Main Actions Available | Allowed Roles | Status | Data Source |
|---|---|---|---|---|---|---|---|---|---|
| 23 | **Provider Workspace Overview (Legacy T-008)** | `/[locale]/workspace` | `src/app/[locale]/(provider)/workspace/page.tsx` | Provider onboarding and profile management hub created in T-008 showing activation CTA (if not a provider yet) or profile completeness, availability/publication toggles, and qualifications list. | `ProviderWorkspaceDashboard`, `ProviderCompletionCard` | Activate provider profile (`/workspace/profile`); toggle `isAvailable` and `isPublished` (`toggleProviderStatusAction`); view public profile (`/providers/[slug]`); edit profile. | Authenticated active users | **Complete** *(Overlaps with `/provider/dashboard`)* | **Real DB** (`getProviderWorkspaceViewModel` querying `provider_profiles`, `categories`, `qualifications`). |
| 24 | **Provider Dashboard (T-022)** | `/[locale]/provider/dashboard` | `src/app/[locale]/provider/dashboard/page.tsx` | Primary operational dashboard for providers with KPI metrics (services, portfolio items, pending/active/completed requests), profile completeness, recent incoming requests, and active services summary. | `ProviderDashboard`, `ProviderStats`, `ProfileCompletion`, `RecentRequests`, `ServiceOverview`, `ProviderQuickActions` | Refresh dashboard (`getProviderDashboardDataAction`); navigate to incoming requests, services manager, add service, portfolio manager, profile editor, or public profile. | Authenticated active users (shows onboarding state if `hasProviderProfile === false`) | **Complete** | **Real DB** (`getProviderDashboardDataAction` querying `profiles`, `provider_profiles`, `services`, `portfolio_items`, `service_requests`). |
| 25 | **Provider Profile & Qualifications Editor** | `/[locale]/workspace/profile` | `src/app/[locale]/(provider)/workspace/profile/page.tsx` | Create or edit the professional provider profile and manage academic/professional qualifications with private document uploads. | `ProviderProfileForm`, `ProviderQualificationsManager`, `ProviderCompletionCard` | Save provider profile (`upsertProviderProfileAction`); toggle availability & publication; add qualification with private PDF/image upload (`addQualificationAction` → `provider-documents` bucket); delete qualification (`deleteQualificationAction`). | Authenticated active users | **Complete** | **Real DB & Storage** (`provider_profiles`, `qualifications`, `categories`, `locations`, `provider-documents` bucket). |
| 26 | **Provider Services Management** | `/[locale]/provider/services` | `src/app/[locale]/(provider)/provider/services/page.tsx` | List, filter, publish/unpublish, edit, and delete the provider's service offerings. | `ProviderServicesManager` | Filter by status tab (`all`, `published`, `draft`, `inactive`); change service status (`updateServiceStatusAction`); delete service (`deleteServiceAction`); open `/provider/services/new` or `/provider/services/[id]/edit`. | Authenticated active users | **Complete** | **Real DB & Storage** (`getProviderServicesWorkspace` querying `services`, `provider_profiles`, `categories`, `subcategories`). |
| 27 | **Create New Service Page** | `/[locale]/provider/services/new` | `src/app/[locale]/(provider)/provider/services/new/page.tsx` | Form to create a new service offering with category/subcategory, pricing model, delivery mode, location,cover image, and publication status. | `ServiceForm` | Fill bilingual titles/descriptions, select category/subcategory, set pricing (`fixed`, `hourly`, `starting_at`, `custom_quote`), upload cover image (`service-images` bucket), save as `draft`, `published`, or `inactive` (`createServiceAction`). | Authenticated provider (shows onboarding prompt if no provider profile exists) | **Complete** | **Real DB & Storage** (`services`, `categories`, `subcategories`, `locations`, `service-images` bucket). |
| 28 | **Edit Service Page** | `/[locale]/provider/services/[id]/edit` | `src/app/[locale]/(provider)/provider/services/[id]/edit/page.tsx` | Edit an existing service owned by the authenticated provider. | `ServiceForm` | Update fields, replace/remove cover image (`service-images` bucket), change status (`updateServiceAction`). Returns 404 if service does not belong to current provider. | Authenticated owning provider | **Complete** | **Real DB & Storage** (`getProviderServiceForEdit`, `updateServiceAction`). |
| 29 | **Provider Portfolio Management** | `/[locale]/provider/portfolio` | `src/app/[locale]/provider/portfolio/page.tsx` | Manage portfolio work samples (grid view, create/edit dialog, publish toggle, delete with storage cleanup). | `PortfolioManager`, `PortfolioGrid`, `PortfolioCard`, `PortfolioForm` | Create portfolio item with image upload (`createPortfolioItemAction` → `portfolio` bucket); edit title/description/image (`updatePortfolioItemAction`); toggle publish (`togglePortfolioItemPublishAction`); delete item (`deletePortfolioItemAction`). | Authenticated provider | **Complete** | **Real DB & Storage** (`getProviderPortfolioItems`, `portfolio_items`, `portfolio` storage bucket). |
| 30 | **Provider Incoming Requests List** | `/[locale]/provider/requests` | `src/app/[locale]/provider/requests/page.tsx` | View and filter all incoming customer service requests assigned to the provider. | `RequestList`, `RequestCard`, `RequestStatusBadge` | Filter by status (`all`, `pending`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`); open `/provider/requests/[id]`. | Authenticated provider | **Complete** | **Real DB** (`getProviderRequests` querying `service_requests`, `services`, `provider_profiles`, `profiles`). |
| 31 | **Provider Request Details Page** | `/[locale]/provider/requests/[id]` | `src/app/[locale]/provider/requests/[id]/page.tsx` | Inspect an incoming request, view customer identity and privacy-gated contact info (unlocked once accepted), and advance request status. | `RequestDetails`, `RequestActions`, `RequestContactSummary`, `RequestStatusTimeline`, `RequestStatusBadge` | Accept (`acceptProviderRequestAction`) or Reject (`rejectProviderRequestAction`) pending requests; Start Work (`startProviderRequestProgressAction`) on accepted requests; Mark Completed (`completeProviderRequestAction`) on in-progress requests; contact customer via validated `tel:`/`wa.me`/`mailto:` when unlocked & permitted. | Authenticated provider assigned to the request (`provider_id === providerProfile.id`) | **Complete** | **Real DB** (`getProviderRequestById`, `updateRequestStatusAction` updating `service_requests`, `request_status_history`, and triggering `notifications`). |
| — | **Provider Reviews Workspace** | `/[locale]/workspace/reviews` *(Defined in `ROUTES.provider.reviews` only)* | *No file exists* | Planned dedicated provider reviews page referenced in `src/lib/constants/index.ts:58`. | None | None | N/A | **Missing** *(Reviews are viewed on `/providers/[slug]` instead)* | N/A |

### D. Admin Pages (5 Routes)

| # | Page Name | Exact Route URL | Source File Path | Main Purpose | Main Components | Main Actions Available | Allowed Roles | Status | Data Source |
|---|---|---|---|---|---|---|---|---|---|
| 32 | **Admin Root Redirect** | `/[locale]/admin` | `src/app/[locale]/admin/page.tsx` | Redirects `/[locale]/admin` immediately to `/[locale]/admin/dashboard`. | Server `redirect()` | Automatic redirect. | Admin only (`src/proxy.ts` + `AdminRootLayout`) | **Complete** | N/A |
| 33 | **Admin Dashboard Overview** | `/[locale]/admin/dashboard` | `src/app/[locale]/admin/dashboard/page.tsx` | Executive overview of live platform counts, security posture cards, and navigation to active and upcoming admin modules. | `AdminLayout`, `AdminOverview`, `AdminSidebar`, `AdminHeader` | View live counts (total users, total providers, verified/pending providers, active services, service requests, customer reviews); navigate to `/admin/users` and `/admin/categories`. (Also shows 5 static *"Upcoming"* cards for future admin modules). | Admin only | **Complete** | **Real DB** (`getAdminOverviewStatsAction` querying `profiles`, `provider_profiles`, `services`, `service_requests`, `reviews`). |
| 34 | **Admin User & Provider Accounts List** | `/[locale]/admin/users` | `src/app/[locale]/admin/users/page.tsx` | Search, filter, paginate, and manage account status (`active`/`suspended`) across all registered users and providers. | `UserTable`, `UserStatusControl` | Search by name/email/provider name; filter by platform role (`user`/`moderator`/`admin`) and account status (`active`/`suspended`); suspend or reactivate non-admin accounts with optional reason (`updateUserAccountStatusAction`); open `/admin/users/[id]`. | Admin only | **Complete in Code** *(Requires `025_user_account_status.sql` on remote DB for RPCs & `admin_audit_logs`; includes direct query fallback)* | **Real DB** (`listAdminUsersAction` calling `admin_list_users` RPC with fallback to direct `profiles` + `provider_profiles` queries). |
| 35 | **Admin User & Provider Account Detail** | `/[locale]/admin/users/[id]` | `src/app/[locale]/admin/users/[id]/page.tsx` | Deep inspection of a user account, linked provider profile, activity counts (services, portfolio, qualifications, requests, reviews), and immutable suspension audit log history. | `UserDetails`, `UserStatusControl` | Suspend or reactivate account with reason (`updateUserAccountStatusAction`); inspect provider verification status, skills, activity metrics, and audit log entries; open public provider profile. | Admin only | **Complete in Code** *(Audit log table requires `025_user_account_status.sql` applied on remote DB)* | **Real DB** (`getAdminUserDetailAction` calling `admin_get_user_detail` RPC with direct query fallback). |
| 36 | **Admin Categories & Subcategories Management** | `/[locale]/admin/categories` | `src/app/[locale]/admin/categories/page.tsx` | Full CRUD, activation/deactivation, and safe service reassignment for marketplace categories and subcategories. | `CategoryTable`, `CategoryForm`, `SubcategoryManager` | Create/edit categories (`createAdminCategoryAction`, `updateAdminCategoryAction`); activate/deactivate categories (`toggleCategoryActiveStatusAction`); add/edit/toggle/delete subcategories (`createAdminSubcategoryAction`, `updateAdminSubcategoryAction`, `toggleSubcategoryActiveStatusAction`, `deleteAdminSubcategoryAction`); reassign linked services & provider profiles before deleting a referenced category (`reassignCategoryServicesAction`, `deleteAdminCategoryAction`). | Admin only | **Complete** | **Real DB** (`getAdminCategoriesOverviewAction` querying `categories`, `subcategories`, `services`, `provider_profiles`). |

---

## 3. Technology Stack

All versions below are verified directly from `package.json` and import analysis across all `303` files in `src/` and `11` files in `tests/`.

| Category | Technology / Library | Installed Version | What It Is Used For in Masarak | Usage Status |
|---|---|---|---|---|
| **Frontend Framework** | `next` (Next.js App Router) | `15.5.29` | Full-stack React framework: Server Components (RSC), Server Actions (`"use server"`), Route Handlers, Middleware (`src/middleware.ts`), dynamic/static routing, metadata generation. | **Actively Used** (443 imports) |
| **Frontend Runtime** | `react` & `react-dom` | `19.1.0` | Component rendering, hooks (`useState`, `useTransition`, `useMemo`, `useEffect`), server/client composition. | **Actively Used** (285 imports) |
| **Programming Languages** | `typescript`, SQL (PostgreSQL), CSS | `^5` | Strict static typing (`strict: true`, `noUncheckedIndexedAccess: true`), PostgreSQL schema/RLS/triggers/RPCs, and CSS custom properties. | **Actively Used** |
| **UI Component Primitives** | `@radix-ui/react-avatar`, `react-checkbox`, `react-dialog`, `react-dropdown-menu`, `react-label`, `react-radio-group`, `react-select`, `react-separator`, `react-slot`, `react-switch`, `react-tabs`, `react-tooltip` | `1.2.x` – `2.4.x` | Accessible headless primitives wrapped by `src/components/ui/*` (Avatar, Checkbox, Dialog, DropdownMenu, Label, RadioGroup, Select, Separator, Button `asChild` Slot, Switch, Tabs, Tooltip). | **Actively Used** (All 12 packages wrapped in `src/components/ui/`) |
| **Icons** | `lucide-react` | `^1.70.0` | All interface icons, category icons (`CategoryIcon`), status indicators, and directional arrows. | **Actively Used** (116 imports) |
| **Styling System** | `tailwindcss`, `@tailwindcss/postcss`, `class-variance-authority`, `clsx`, `tailwind-merge` | Tailwind `^4`, CVA `^0.7.1`, clsx `^2.1.1`, tailwind-merge `^3.7.0` | CSS-first Tailwind v4 (`@theme inline` in `src/styles/globals.css`), Warm Earth OKLCH semantic tokens, logical RTL/LTR spacing, component variant definitions (`cva`), and class merging (`cn()`). | **Actively Used** |
| **Animation Library** | `motion` (Framer Motion v12+ package `motion/react`) | `^14.11.1` | Entrance animations (`FadeIn`, `StaggerContainer`, `StaggerItem`), card hover lift (`HoverLift`), and `<MotionConfig reducedMotion="user">`. | **Actively Used** (49 occurrences) |
| **Backend Architecture** | Next.js Server Actions + RSC Queries + Edge Middleware + PostgreSQL Triggers/RPCs | Next.js `15.5.29` | 13 `"use server"` action modules for mutations and dashboard fetches, RSC query modules for public pages, `src/middleware.ts` + `src/proxy.ts` for session/RBAC enforcement, and PostgreSQL triggers for notifications & status history. | **Actively Used** |
| **Database** | Supabase PostgreSQL | `@supabase/supabase-js` `^2.119.0` | Relational storage (`14` tables, `2` views, `7` enums), Row Level Security (RLS), triggers, and `SECURITY DEFINER` RPCs. | **Actively Used** |
| **Authentication** | `@supabase/ssr` + Supabase Auth | `^0.12.7` | Cookie-backed SSR authentication (`createBrowserClient`, `createServerClient`), JWT verification via `supabase.auth.getUser()`, PKCE/OTP callback exchange. | **Actively Used** |
| **File & Image Storage** | Supabase Storage | `@supabase/supabase-js` `^2.119.0` | Four storage buckets (`avatars`, `provider-documents`, `service-images`, `portfolio`) uploaded/removed via server actions (`supabase.storage.from(bucket).upload/remove`). | **Actively Used** |
| **Form Handling** | `react-hook-form` + `@hookform/resolvers` | `^7.91.0` / `^7.0.5` | Client-side form state, dirty tracking, field controllers, and Zod resolver binding in auth, user profile, provider profile, and service forms. *(Note: newer features like requests, portfolio, reviews, and admin categories use manual `React.useState` forms instead).* | **Actively Used** (9 forms) |
| **Validation** | `zod` | `^3.25.76` | Schema validation in authentication, users, providers, categories, services, and search. *(Note: T-016 through T-028 use custom TypeScript validator functions in `lib/*-validation.ts` instead of Zod).* | **Actively Used** (45 occurrences) |
| **State Management** | React local state (`useState`, `useTransition`), React Context (`ThemeProvider`), and URL `searchParams` | React `19.1.0` | No external state library (no Redux/Zustand). Search/filter state is synchronized with URL query parameters; theme/locale direction lives in `ThemeProvider`. | **Actively Used** |
| **Data Fetching & Caching** | Next.js App Router RSC `async/await` + `revalidatePath` | Next.js `15.5.29` | Server Components fetch directly via `createSupabaseServerClient()`; mutations call `revalidatePath()` across `/ar/...` and `/en/...`. No React Query or SWR. | **Actively Used** |
| **Routing & i18n** | `next-intl` | `^4.14.9` | Localized path prefixing (`/ar`, `/en`, `localePrefix: "always"`), localized `Link`/`useRouter`/`redirect`, server/client message loading from `messages/ar.json` and `messages/en.json` (`2,039` lines each). | **Actively Used** (176 imports) |
| **Maps & Location Services** | Custom DB table `public.locations` + static city/area lists (`YEMEN_CITIES`) | N/A (No third-party map SDK) | `public.locations` stores `latitude` and `longitude` columns, **but no map library (Leaflet, Mapbox, Google Maps) is installed or used**. Locations are selected via city dropdowns and free-text area inputs. | **Partially Used** (Text/dropdown only; DB coordinates unused) |
| **Testing Tools** | `@playwright/test` + Node `node:assert/strict` | `^1.65.1` | 10 Playwright E2E spec files (`210` tests across desktop & mobile Chromium projects) running against `next start`. | **Actively Used** |
| **Deployment & Hosting** | Vercel (target platform) + Next.js standalone/standard build | Next.js `15.5.29` | Configured via `next.config.ts` (security headers, `next-intl` plugin) and documented for Vercel + Supabase Cloud. | **Configured (Not Deployed)** |
| **Development Tools** | `eslint`, `eslint-config-next`, `@eslint/eslintrc`, `postcss` | ESLint `^9`, Next `15.5.29` | Flat ESLint config (`eslint.config.mjs`) with architectural boundary rules (`no-restricted-imports` preventing `src/types/*` from importing features/app and `src/features/*` from importing `src/app/*`). | **Actively Used** |

### Dependency Audit Findings (Unnecessary, Duplicated, or Conflicting Patterns)
1. **Zero unused npm packages in `package.json`**: Every single dependency in `dependencies` (26 packages) and `devDependencies` (11 packages) is imported and used by the build, UI primitives, or test runner.
2. **Inconsistent Form & Validation Stack Across Tasks (Architectural Drift)**:
   - Tasks T-006 through T-013 use **`react-hook-form` + `@hookform/resolvers/zod` + `zod`** (`schemas.ts`).
   - Tasks T-016 through T-026 (`portfolio`, `reviews`, `requests`, `admin/users`, `admin/categories`) bypass `react-hook-form` and `zod` entirely, implementing manual `useState` forms and bespoke procedural validation files (`lib/*-validation.ts`).
3. **Transitive npm Audit Advisories**: `npm audit` reports `9` transitive advisories (`7 moderate, 2 high`) in the dependency tree that should be reviewed before production launch.

---

## 4. Project Architecture and File Structure

### 4.1 High-Level Directory Tree
```text
MASARIK/
├── .env.example                       # Documented environment variable template
├── eslint.config.mjs                  # ESLint 9 flat config + architectural import boundaries
├── next.config.ts                     # Next.js 15.5 config, next-intl plugin, HTTP security headers
├── package.json                       # Scripts & dependencies
├── playwright.config.ts               # Desktop + Mobile Chromium E2E test configuration
├── tsconfig.json                      # Strict TypeScript configuration (@/* -> ./src/*)
├── docs/                              # Architecture, database, auth, testing & deployment docs (11 files)
├── messages/
│   ├── ar.json                        # Arabic (RTL) translation catalog (2,039 lines)
│   └── en.json                        # English (LTR) translation catalog (2,039 lines)
├── public/
│   └── fonts/                         # Self-hosted Lemonada WOFF2 fonts (Arabic & Latin subsets)
├── supabase/
│   ├── config.toml                    # Local Supabase CLI project config
│   ├── full_setup.sql                 # Empty file (0 lines — unused placeholder)
│   └── migrations/                    # 18 SQL migrations (schema, RLS, triggers, RPCs, storage buckets)
├── tests/
│   └── e2e/                           # 10 Playwright E2E spec files + shared helpers.ts
└── src/
    ├── middleware.ts                  # Edge entrypoint composing next-intl + Supabase session + admin proxy
    ├── proxy.ts                       # Server-verified administrator route guard (/admin/*)
    ├── app/                           # Next.js App Router root & localized [locale] route tree (57 files)
    ├── components/
    │   ├── ui/                        # 19 Radix/Tailwind design system primitives + index.ts barrel
    │   ├── layouts/                   # Active page shells (PublicLayout, CustomerLayout, ProviderLayout, headers/sidebars)
    │   ├── layout/                    # Container primitive + 2 UNUSED duplicate header/footer files
    │   ├── navigation/                # MainNavigation, MobileNavigation, UserMenu, LanguageSwitcher
    │   └── shared/                    # ThemeProvider, ThemeToggle, MotionPrimitives, DesignSystemShowcase, duplicate LanguageSwitcher
    ├── config/                        # site.ts (metadata/locales) & theme.ts (Warm Earth tokens + inline theme script)
    ├── features/                      # 14 domain feature modules (175 files, 46,499 lines)
    │   ├── admin/                     # Admin overview, user status management, category/subcategory CRUD
    │   ├── authentication/            # Login, register, forgot/reset password, sign-out, session guards
    │   ├── categories/                # Public category directory & category detail views + unused admin actions
    │   ├── customer-dashboard/        # Customer KPI dashboard (/customer/dashboard)
    │   ├── home/                      # Public landing page sections & server actions
    │   ├── notifications/             # NotificationBell, dropdown list, read/create server actions
    │   ├── portfolio/                 # Provider portfolio CRUD & storage upload manager
    │   ├── provider-dashboard/        # Provider KPI dashboard (/provider/dashboard)
    │   ├── providers/                 # Provider profile editor, qualifications, public directory/profile, contact visibility
    │   ├── requests/                  # Service request creation, lists, details, status transitions, contact summary
    │   ├── reviews/                   # Review CRUD actions, form, list, summary (UNMOUNTED in active pages)
    │   ├── search/                    # Unified search engine, query parser, filter panel/drawer, sort
    │   ├── services/                  # Provider service CRUD + public service directory & detail views
    │   └── users/                     # Personal profile view/edit, avatar upload hook & server actions
    ├── hooks/                         # Shared React hooks (use-debounce.ts, use-media-query.ts)
    ├── lib/
    │   ├── constants/                 # Global ROUTES, locale constants, protected/guest route prefixes
    │   ├── i18n/                      # next-intl routing, navigation wrappers, server request config
    │   ├── supabase/                  # browser.ts, server.ts, middleware.ts Supabase SSR clients
    │   ├── utils/                     # cn() Tailwind class merger
    │   ├── env.ts                     # Validated environment access + service-role browser leak guard
    │   ├── fonts.ts                   # Lemonada next/font/local configuration
    │   └── motion.ts                  # Centralized animation durations, easings, and variants
    ├── styles/
    │   └── globals.css                # Warm Earth OKLCH light/dark variables, RTL tracking reset, reduced-motion rules
    └── types/                         # 12 shared cross-boundary TypeScript contract files (database.ts, etc.)
```

### 4.2 Architectural Responsibilities & Route Group Structure
- **Strict Import Direction (`eslint.config.mjs`)**:
  - `src/types/**` cannot import from `@/features/*` or `@/app/*`.
  - `src/features/**` cannot import from `@/app/*`.
  - `src/app/**` acts as a thin routing/composition layer that awaits params, enforces page-level auth (`requireAuthenticatedUser` / `requireAdminAccess`), fetches initial server data, and renders feature components.
- **Route Organization Split in `src/app/[locale]/`**:
  - Earlier tasks (T-006 through T-015) placed routes inside parenthesized route groups: `(public)`, `(auth)`, `(customer)` (`/account`, `/profile`, `/profile/edit`), `(provider)` (`/workspace`, `/workspace/profile`, `/provider/services/*`), and an empty `(admin)` group.
  - Later tasks (T-016 through T-026) created non-parenthesized URL directories directly under `src/app/[locale]/`: `src/app/[locale]/customer/*` (`/customer/dashboard`, `/customer/requests/*`), `src/app/[locale]/provider/*` (`/provider/dashboard`, `/provider/portfolio`, `/provider/requests/*`), and `src/app/[locale]/admin/*` (`/admin/dashboard`, `/admin/users/*`, `/admin/categories`).
  - Both `(customer)/layout.tsx` and `customer/layout.tsx` render `<CustomerLayout>`, and both `(provider)/layout.tsx` and `provider/layout.tsx` render `<ProviderLayout>`, so the user sees a consistent shell despite the duplicated layout files.

---

## 5. Database and Supabase Audit

### 5.1 Environment Configuration Status (Names Only — No Secrets Exposed)
Verified from `.env.example`, `.env.local` (keys inspected programmatically without printing values), and `src/lib/env.ts`:
- `NEXT_PUBLIC_SITE_URL`: **Present** (`http://localhost:3000` locally).
- `NEXT_PUBLIC_SUPABASE_URL`: **Present** (points to a remote Supabase Cloud project).
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: **Present** (valid format).
- `SUPABASE_SERVICE_ROLE_KEY`: **Present** in `.env.local`, **never prefixed with `NEXT_PUBLIC_`**, and **never called anywhere in application code** (`getServerServiceRoleKey()` in `src/lib/env.ts` has `0` callers across `src/`).

### 5.2 Migration Files & Live Remote Execution Verification
There are **18 `.sql` files** in `supabase/migrations/` (plus an empty `0`-line `supabase/full_setup.sql`):

| # | Migration File | Purpose | Verified Status on Connected Remote Supabase DB |
|---|---|---|---|
| 1 | `20261110000001_foundation_extensions_and_types.sql` | `pgcrypto`, `pg_trgm`, 5 foundation enums, `handle_updated_at()` trigger function. | **Applied** (Enums & dependent tables live) |
| 2 | `20261110000002_foundation_locations_and_catalog.sql` | Creates `locations`, `categories`, `subcategories`. | **Applied** (`locations`: 26 rows; `categories`: 5 rows; `subcategories`: 21 rows) |
| 3 | `20261110000003_foundation_profiles_and_providers.sql` | Creates `profiles`, `provider_profiles`, and `on_auth_user_created` trigger. | **Applied** (HTTP 200) |
| 4 | `20261110000004_foundation_services.sql` | Creates `services`. | **Applied** (HTTP 200) |
| 5 | `20261110000005_foundation_rls_and_security.sql` | Enables RLS + policies on foundation tables, creates `public_profiles` view, privilege guards. | **Applied** (`public_profiles`: HTTP 200, 1 row) |
| 6 | `20261110000006_user_profile_management_and_storage.sql` | Adds `bio`, `city`, `area`, `contact_email`, `is_phone_visible`, `is_email_visible` to `profiles`; creates `avatars` bucket. | **Applied** (HTTP 200) |
| 7 | `20261110000007_provider_profile_management.sql` | Extends `provider_profiles`; creates `qualifications`, `public_qualifications` view, and private `provider-documents` bucket. | **Applied** (`qualifications` & `public_qualifications`: HTTP 200) |
| 8 | `20261110000008_categories_and_specializations.sql` | Adds `icon_name` to `subcategories` and seeds 5 categories, 21 subcategories, and 26 Yemeni locations. | **Applied** (Exact 5 categories, 21 subcategories, 26 locations verified live) |
| 9 | `20261110000009_services_management.sql` | Extends `services` (`status`, `pricing_unit`, `delivery_type`, `city`, `area`, `cover_image_url`), sync trigger, `service-images` bucket. | **Applied** (HTTP 200) |
| 10 | `20261110000010_core_search_foundation.sql` | Adds trigram (`gin_trgm_ops`) and composite indexes on `provider_profiles` and `services` for search. | **Applied** |
| 11 | `20261110000016_create_portfolio_items.sql` | Creates `portfolio_items` and public `portfolio` storage bucket. | **Applied** (`portfolio_items`: HTTP 200) |
| 12 | `20261110000017_create_reviews.sql` | Creates `reviews` and `check_review_eligibility()` trigger. | **Applied** (`reviews`: HTTP 200) |
| 13 | `20261110000018_create_service_requests.sql` | Creates `service_requests`, `check_service_request_eligibility()` trigger, and links `reviews.service_request_id` FK. | **Applied** (`service_requests`: HTTP 200) |
| 14 | `20261110000019_request_status_history.sql` | Aligns `service_requests.status` (`rejected`), creates `request_status_history` + state-machine & history triggers. | **Applied** (`request_status_history`: HTTP 200) |
| 15 | `20261110000020_create_notifications.sql` | Creates `notifications` and `handle_service_request_notification()` trigger. | **Applied** (`notifications`: HTTP 200) |
| 16 | `20261110000024_admin_roles.sql` | Creates `admin_roles`, updates `is_admin()`, creates `get_admin_platform_stats()` RPC. | **NOT Applied on Remote DB** (`HTTP 404 PGRST205: Could not find table 'public.admin_roles'`) |
| 17 | `024_admin_roles.sql` | **Byte-identical duplicate** (SHA-256 `E8CD10F9...`) of `20261110000024_admin_roles.sql`. | **Duplicate File & NOT Applied on Remote DB** |
| 18 | `025_user_account_status.sql` | Adds `email`, `account_status`, `suspended_at`, `suspended_by`, `suspension_reason` to `profiles`; creates `admin_audit_logs`; adds restrictive suspended-user RLS policies and admin RPCs (`admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status`). | **NOT Applied on Remote DB** (`HTTP 404 PGRST205: Could not find table 'public.admin_audit_logs'`) |

### 5.3 Complete Table & View Inventory (14 Tables + 2 Views)

| # | Table / View | Purpose | Main Columns | Foreign Keys & Relationships | Important Constraints & Triggers | RLS Policies | App Usage |
|---|---|---|---|---|---|---|---|
| 1 | `public.locations` | Hierarchical geographic catalog of Yemeni cities and districts. | `id`, `parent_id`, `level` (`city`\|`district`), `slug`, `name_ar`, `name_en`, `country_code` (`'YE'`), `latitude`, `longitude`, `sort_order`, `is_active`, timestamps | `parent_id -> locations(id) ON DELETE RESTRICT` | `UNIQUE(slug)`, `chk_locations_hierarchy_level` (city has `parent_id IS NULL`, district has `parent_id IS NOT NULL`), coordinate bounds check. | `locations_select_public_active_or_staff`, `locations_insert/update/delete_admin_only` | **Actively Used** (4 files; coordinates `latitude`/`longitude` unused) |
| 2 | `public.categories` | Top-level marketplace service categories. | `id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active`, timestamps | Referenced by `subcategories`, `provider_profiles`, `services` | `UNIQUE(slug)`, `UNIQUE(name_ar)`, `UNIQUE(name_en)`, kebab-case slug regex, min 2-char names. | `categories_select_public_active_or_staff`, `categories_insert/update/delete_admin_only` | **Actively Used** (5 files) |
| 3 | `public.subcategories` | Specializations belonging to a parent category. | `id`, `category_id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `icon_name`, `sort_order`, `is_active`, timestamps | `category_id -> categories(id) ON DELETE RESTRICT` | `UNIQUE(slug)`, `UNIQUE(id, category_id)` (supports composite FK from `services`), `UNIQUE(category_id, name_ar)`, `UNIQUE(category_id, name_en)`. | `subcategories_select_public_active_or_staff`, `subcategories_insert/update/delete_admin_only` | **Actively Used** (3 files) |
| 4 | `public.profiles` | 1:1 personal user profile and platform role/status record for every `auth.users` account. | `id`, `full_name`, `avatar_url`, `phone`, `contact_email`, `is_phone_visible`, `is_email_visible`, `bio`, `city`, `area`, `location_id`, `role` (`user`\|`moderator`\|`admin`), `preferred_locale` (`ar`\|`en`), `is_active`, plus (in `025`) `email`, `account_status` (`active`\|`suspended`), `suspended_at`, `suspended_by`, `suspension_reason`, timestamps | `id -> auth.users(id) ON DELETE CASCADE`, `location_id -> locations(id) ON DELETE SET NULL`, `suspended_by -> profiles(id) ON DELETE SET NULL` | Phone regex `^\+?[0-9]{7,15}$`, email regex, name 2–120 chars, bio ≤ 500 chars. Triggers: `protect_profile_privileged_columns` (blocks role/status self-escalation), `sync_profile_account_status`. | `profiles_select_own_or_staff` (**owner or moderator/admin only**), `profiles_insert_own`, `profiles_update_own_or_admin`, `profiles_delete_admin_only`, `profiles_restrict_suspended_self_update` | **Actively Used** (19 files) |
| 5 | `public.provider_profiles` | Optional 1:1 professional specialist profile linked to a user's `profiles` row. | `id`, `user_id`, `slug`, `display_name`, `headline_ar`, `headline_en`, `bio_ar`, `bio_en`, `primary_category_id`, `primary_specialization`, `skills` (`text[]`), `years_of_experience`, `experience_summary`, `location_id`, `city`, `area`, `delivery_preference` (`in_person`\|`remote`\|`both`), `verification_status` (`unverified`\|`pending`\|`verified`\|`rejected`), `verified_at`, `is_available`, `is_published`, timestamps | `user_id -> profiles(id) ON DELETE CASCADE`, `primary_category_id -> categories(id) ON DELETE SET NULL`, `location_id -> locations(id) ON DELETE SET NULL` | `UNIQUE(user_id)`, `UNIQUE(slug)`, experience 0–70, `array_length(skills, 1) <= 25`, verified timestamp consistency. Trigger: `protect_provider_privileged_columns` (blocks owner from self-verifying). | `provider_profiles_select_published_or_owner_or_staff` (requires `is_published = true` and active owner for public), `insert_owner`, `update_owner_or_staff`, `delete_owner_or_admin`, plus `025` restrictive suspended policies. | **Actively Used** (17 files) |
| 6 | `public.services` | Bookable service offerings created by a provider. | `id`, `provider_id`, `category_id`, `subcategory_id`, `location_id`, `slug`, `title_ar`, `title_en`, `description_ar`, `description_en`, `pricing_model` (`fixed`\|`hourly`\|`starting_at`\|`custom_quote`), `price_amount`, `currency_code` (`'YER'`), `pricing_unit`, `delivery_mode` (`onsite`\|`remote`\|`hybrid`), `delivery_type` (`in_person`\|`remote`\|`both`), `city`, `area`, `cover_image_url`, `status` (`draft`\|`published`\|`inactive`), `is_active`, timestamps | `provider_id -> provider_profiles(id) ON DELETE CASCADE`, `category_id -> categories(id) ON DELETE RESTRICT`, `(subcategory_id, category_id) -> subcategories(id, category_id) ON DELETE RESTRICT`, `location_id -> locations(id) ON DELETE SET NULL` | `UNIQUE(slug)`, composite FK guarantees subcategory belongs to category, pricing consistency check (`price_amount IS NOT NULL` unless `custom_quote`). Trigger: `sync_service_publication_status` syncs `status` ↔ `is_active`. | `services_select_active_published_or_owner_or_staff` (public sees only `status = 'published' AND is_active = true` on published active providers), `insert_provider_owner`, `update_provider_owner_or_staff`, `delete_provider_owner_or_admin`, plus `025` suspended policies. | **Actively Used** (10 files) |
| 7 | `public.qualifications` | Academic degrees, certificates, and licenses for a provider, with optional private document path. | `id`, `provider_id`, `verified_by`, `title`, `institution_name`, `credential_type` (`degree`\|`certificate`\|`license`\|`training`\|`award`\|`experience`), `issue_year`, `document_storage_path`, `document_file_name`, `verification_status` (`pending`\|`verified`\|`rejected`), `verified_at`, timestamps | `provider_id -> provider_profiles(id) ON DELETE CASCADE`, `verified_by -> profiles(id) ON DELETE SET NULL` | Title/institution 2–160 chars, `issue_year` 1950–2100. Trigger: `protect_qualification_privileged_columns` (blocks provider from marking own qualification `verified`). | `qualifications_select_published_provider_or_owner_or_staff`, `insert_provider_owner`, `update_provider_owner_or_staff`, `delete_provider_owner_or_admin`, plus `025` suspended policies. | **Actively Used** (3 files) |
| 8 | `public.portfolio_items` | Visual work samples uploaded by a provider. | `id`, `provider_id`, `title`, `description`, `image_url`, `is_published`, timestamps | `provider_id -> provider_profiles(id) ON DELETE CASCADE` | Title 2–160 chars, description ≤ 2000 chars, non-empty `image_url`. | `portfolio_items_select` (published items on published providers, or owner/staff), `insert_owner`, `update_owner`, `delete_owner`, plus `025` suspended policies. | **Actively Used** (4 files) |
| 9 | `public.service_requests` | Customer service requests sent to a provider for a specific service. | `id`, `customer_id`, `provider_id`, `service_id`, `description`, `location`, `delivery_type` (`in_person`\|`remote`\|`both`), `status` (`pending`\|`accepted`\|`rejected`\|`in_progress`\|`completed`\|`cancelled`), timestamps | `customer_id -> profiles(id) ON DELETE CASCADE`, `provider_id -> provider_profiles(id) ON DELETE CASCADE`, `service_id -> services(id) ON DELETE RESTRICT` | Description 10–3000 chars. Triggers: `check_service_request_eligibility` (prevents self-request, inactive/unpublished service/provider, or suspended party), `validate_service_request_status_transition` (enforces role-based state machine), `record_service_request_status_history`, `handle_service_request_notification`. | `service_requests_select` (customer, assigned provider, or staff), `service_requests_insert_customer`, `service_requests_update` (customer, assigned provider, or staff), `service_requests_delete` (admin only), plus `025` suspended policies. | **Actively Used** (5 files) |
| 10 | `public.request_status_history` | Immutable audit trail of status transitions on a service request. | `id`, `request_id`, `previous_status`, `new_status`, `changed_by`, `created_at` | `request_id -> service_requests(id) ON DELETE CASCADE`, `changed_by -> profiles(id) ON DELETE CASCADE` | Status check constraints. Populated automatically by `AFTER INSERT OR UPDATE OF status` trigger on `service_requests` (and fallback insert in action). | `request_status_history_select` (request customer, request provider, or staff), `request_status_history_insert` (actor must be request customer, provider, or staff). No UPDATE/DELETE policies (append-only). | **Actively Used** (2 files) |
| 11 | `public.reviews` | Verified 1–5 star customer ratings and comments for completed requests. | `id`, `customer_id`, `provider_id`, `service_request_id`, `rating`, `comment`, timestamps | `customer_id -> profiles(id) ON DELETE CASCADE`, `provider_id -> provider_profiles(id) ON DELETE CASCADE`, `service_request_id -> service_requests(id) ON DELETE RESTRICT` | `rating BETWEEN 1 AND 5`, `comment` 5–2000 chars, `UNIQUE(service_request_id)`. Trigger: `check_review_eligibility` (blocks self-review; requires `service_request_id` if unset or verifies request belongs to customer/provider and has `status = 'completed'`). | `reviews_select_public` (`USING (true)`), `reviews_insert_customer`, `reviews_update_customer`, `reviews_delete_customer_or_admin`, plus `025` suspended policies. | **Partially Used** (Read queries active in 5 files; write actions in `src/features/reviews/actions/review-actions.ts` are **unmounted** in UI) |
| 12 | `public.notifications` | In-app notifications for request lifecycle events, reviews, verification, and announcements. | `id`, `recipient_id`, `type`, `title`, `message`, `related_entity_id`, `is_read`, `created_at` | `recipient_id -> profiles(id) ON DELETE CASCADE` | `type` check constraint (10 allowed event types), title 1–250 chars, message 1–1000 chars. Automatically populated by DB trigger `trg_service_requests_notify`. | `notifications_select_recipient`, `notifications_update_recipient`, `notifications_delete_recipient`, `notifications_insert_participant` (allows request participants to insert for counterparty). | **Actively Used** (1 feature module, mounted in all authenticated headers) |
| 13 | `public.admin_roles` | Dedicated administrator role assignment table created in migration `024`. | `id`, `user_id`, `role` (`admin`\|`super_admin`\|`support_admin`), `permissions` (`text[]`), `is_active`, `notes`, `assigned_by`, timestamps | `user_id -> profiles(id) ON DELETE CASCADE`, `assigned_by -> profiles(id) ON DELETE SET NULL` | `UNIQUE(user_id, role)`. Trigger: `guard_admin_role_assignment` prevents non-admins from modifying `admin_roles`. | `Admins can view admin_roles`, `Admins can manage admin_roles` (`USING (public.is_admin())`). | **Queried in Code (2 files), Missing on Remote DB** |
| 14 | `public.admin_audit_logs` | Immutable log of admin user suspension and reactivation actions (`025`). | `id`, `admin_id`, `target_user_id`, `action_type` (`suspend_user`\|`reactivate_user`), `previous_status`, `new_status`, `reason`, `created_at` | `admin_id -> profiles(id) ON DELETE RESTRICT`, `target_user_id -> profiles(id) ON DELETE CASCADE` | Action & status check constraints, reason ≤ 500 chars. | `admin_audit_logs_select_admin`, `admin_audit_logs_insert_admin`. No UPDATE/DELETE policies (immutable). | **Queried in Code (1 file + RPCs), Missing on Remote DB** |
| V1 | `public.public_profiles` *(View)* | Privacy-safe projection of `public.profiles` (`security_invoker = false`) for public provider/reviewer display. | `id`, `full_name`, `avatar_url`, `location_id`, `preferred_locale`, `created_at` | Projection of `public.profiles WHERE is_active = true` | Intentionally excludes `phone`, `contact_email`, `is_phone_visible`, `is_email_visible`, and `role`. | `GRANT SELECT ON public.public_profiles TO anon, authenticated`. | **Actively Used** (5 files) |
| V2 | `public.public_qualifications` *(View)* | Privacy-safe projection of `public.qualifications` excluding private document storage paths. | `id`, `provider_id`, `title`, `institution_name`, `credential_type`, `issue_year`, `verification_status`, `verified_at`, `created_at` | Projection of `public.qualifications` for active published providers | Intentionally excludes `document_storage_path`, `document_file_name`, `verified_by`. | `GRANT SELECT ON public.public_qualifications TO anon, authenticated`. | **Unused in Code** (`src/features/providers/queries.ts` queries `public.qualifications` directly instead of `public_qualifications`) |

### 5.4 Storage Buckets & Upload/Deletion Logic

| Bucket ID | Visibility | Max File Size | Allowed MIME Types | Storage RLS Policies (`storage.objects`) | Application Upload & Deletion Logic |
|---|---|---|---|---|---|
| `avatars` | **Public** (`public = true`) | `2 MB` (`2,097,152` bytes) | `image/jpeg`, `image/png`, `image/webp` | Public `SELECT`; authenticated `INSERT`/`UPDATE`/`DELETE` restricted to `(storage.foldername(name))[1] = auth.uid()::text`. | `uploadProfileAvatarAction` & `removeProfileAvatarAction` in `src/features/users/actions.ts` upload to `${user.id}/avatar-${Date.now()}.${ext}` and update `profiles.avatar_url`. *(Note: does not delete the previous avatar file on replacement).* |
| `provider-documents` | **Private** (`public = false`) | `5 MB` (`5,242,880` bytes) | `application/pdf`, `image/jpeg`, `image/png`, `image/webp` | `SELECT` restricted to folder owner (`auth.uid()`) or `public.is_moderator_or_admin()`; `INSERT`/`UPDATE` owner only; `DELETE` owner or `is_admin()`. | `addQualificationAction` & `deleteQualificationAction` in `src/features/providers/actions.ts` upload to `${user.id}/qualifications/${Date.now()}-${uuid}.${ext}` and remove the object from storage when a qualification is deleted. |
| `service-images` | **Public** (`public = true`) | `5 MB` (`5,242,880` bytes) | `image/jpeg`, `image/png`, `image/webp` | Public `SELECT`; `INSERT`/`UPDATE` folder owner (`auth.uid()`); `DELETE` owner or `is_admin()`. | `createServiceAction`, `updateServiceAction`, `deleteServiceAction` in `src/features/services/actions.ts` upload to `${user.id}/services/${Date.now()}-${uuid}.${ext}`, delete old cover image on replacement/removal, and delete the cover image when the service is deleted. |
| `portfolio` | **Public** (`public = true`) | `5 MB` (`5,242,880` bytes) | `image/jpeg`, `image/png`, `image/webp` | Public `SELECT`; `INSERT`/`UPDATE` folder owner (`auth.uid()`); `DELETE` owner or `is_admin()`. | `createPortfolioItemAction`, `updatePortfolioItemAction`, `deletePortfolioItemAction` in `src/features/portfolio/actions/portfolio-actions.ts` upload to `${user.id}/portfolio/${Date.now()}-${uuid}.${ext}` and remove the old image on update or deletion. |

### 5.5 Schema Redundancies, Missing Policies, and Database Flaws Identified
1. **Critical Privacy / RLS Mismatch on Opt-In Public Contact Info (`profiles_select_own_or_staff`)**:
   - `public.profiles` has RLS policy `profiles_select_own_or_staff` (`auth.uid() = id OR public.is_moderator_or_admin()`).
   - Meanwhile, `src/features/providers/queries.ts` (line 281), `src/features/services/queries.ts` (line 411), and `src/features/requests/actions/request-actions.ts` (lines 153, 197) query `public.profiles` using the caller's SSR anon/authenticated client to read `phone, contact_email, is_phone_visible, is_email_visible` for another user (the provider or the customer).
   - Because of `profiles_select_own_or_staff`, PostgreSQL returns `null` / `0 rows` whenever an anonymous visitor or normal customer views another user's provider profile, service detail, or request! While this fails closed (never leaking private numbers), **even when a provider or customer explicitly toggles `is_phone_visible = true` or `is_email_visible = true`, external visitors cannot see their phone, WhatsApp, or email buttons**.
2. **Public Exposure of Qualification Document Storage Paths (`public.qualifications` vs `public.public_qualifications`)**:
   - Migration 7 created `public.public_qualifications` specifically to strip `document_storage_path` and `document_file_name`, but also added RLS policy `qualifications_select_published_provider_or_owner_or_staff` directly on `public.qualifications`, and `src/features/providers/queries.ts:321` selects from `public.qualifications` (including `document_file_name`, though it maps `hasDocument: Boolean(q.document_storage_path)`). While the `provider-documents` bucket itself is private, `anon` users querying the PostgREST endpoint `/rest/v1/qualifications` directly can read `document_storage_path` and `document_file_name` of published providers unless column-level privileges or `public_qualifications` is used.
3. **Duplicated Columns Across 4 Core Tables**:
   - **Location duplication:** `profiles`, `provider_profiles`, and `services` each have **both** a relational `location_id uuid REFERENCES public.locations(id)` **and** free-text `city text` + `area text` columns.
   - **Service delivery mode duplication:** `services` has **both** `delivery_mode` (`'onsite' | 'remote' | 'hybrid'`) **and** `delivery_type` (`'in_person' | 'remote' | 'both'`).
   - **Service status duplication:** `services` has **both** `is_active boolean` **and** `status` (`'draft' | 'published' | 'inactive'`), kept in sync by `sync_service_publication_status()`.
   - **User status duplication:** `profiles` has **both** `is_active boolean` **and** `account_status` (`'active' | 'suspended'`), kept in sync by `sync_profile_account_status()`.
   - **User email duplication:** `profiles` has **both** `contact_email` (migration 6) **and** synced auth `email` (migration 025).
   - **Admin role duplication:** Admin status is stored in **both** `profiles.role = 'admin'` (migration 3) **and** `public.admin_roles` (migration 024).
4. **Duplicate & Misordered Migration Files**:
   - `supabase/migrations/024_admin_roles.sql` and `supabase/migrations/20261110000024_admin_roles.sql` are byte-for-byte identical.
   - `024_admin_roles.sql` and `025_user_account_status.sql` sort alphabetically **before** `20261110000001_*`, breaking `supabase db push` on a fresh database.
   - `supabase/full_setup.sql` is an empty 0-byte file.

---

## 6. Authentication and Permissions

### 6.1 Authentication Lifecycle Implementation
- **Registration (`registerAction` in `src/features/authentication/actions.ts`):**
  - Validates `fullName`, `email`, `password` (≥8 chars, letters + digits), and `confirmPassword` on both client (React Hook Form + Zod) and server (`createRegisterSchema`).
  - Calls `supabase.auth.signUp({ email, password, options: { data: { full_name, preferred_locale }, emailRedirectTo: "${NEXT_PUBLIC_SITE_URL}/${locale}/auth/callback?next=/account" } })`.
  - PostgreSQL trigger `on_auth_user_created` (`public.handle_new_auth_user()`) automatically inserts a matching `public.profiles` row with `role = 'user'`, `is_active = true`, `account_status = 'active'`.
  - Handles both immediate-session mode (`requiresEmailConfirmation: false` → redirects to `/[locale]/account`) and email-confirmation mode (`requiresEmailConfirmation: true` → displays confirmation alert).
- **Login (`loginAction` in `src/features/authentication/actions.ts`):**
  - Validates credentials with `createLoginSchema`, calls `supabase.auth.signInWithPassword`, then immediately queries `public.profiles` (`is_active`, `account_status`).
  - If `profile.is_active === false || profile.account_status === "suspended"`, immediately calls `supabase.auth.signOut()` and returns a localized `accountDeactivated` error.
  - Sanitizes `next` via `sanitizeRedirectPath()` (blocking `//`, `\`, `://`, and guest-only auth routes) before returning `redirectTo`.
- **Logout (`logoutAction` & `SignOutButton`):**
  - Calls `supabase.auth.signOut()`, clearing SSR auth cookies, and redirects to `/[locale]/login`.
- **Session Management (`src/middleware.ts` → `src/lib/supabase/middleware.ts`):**
  - Composes `next-intl` middleware with `@supabase/ssr` `createServerClient`.
  - Always calls **`supabase.auth.getUser()`** (never `getSession()`) to verify the JWT against Supabase Auth and refresh expired tokens into response cookies (`sameSite: "lax"`, `secure: NODE_ENV === "production"`).
  - For protected and guest-only routes, also queries `public.profiles` (`is_active, account_status`); if a logged-in user has been suspended mid-session, middleware calls `supabase.auth.signOut()`, clears all `sb-*` cookies, and redirects to `/[locale]/login?error=account_deactivated`.
- **Password Recovery & Email Verification:**
  - `forgotPasswordAction` calls `supabase.auth.resetPasswordForEmail` pointing to `/[locale]/auth/callback?next=/reset-password`.
  - `src/app/[locale]/(auth)/auth/callback/route.ts` handles both PKCE (`?code=...` via `exchangeCodeForSession`) and OTP (`?token_hash=...&type=recovery|signup|email` via `verifyOtp`).
  - `updatePasswordAction` calls `supabase.auth.updateUser({ password })` and redirects to `/[locale]/login?status=password_updated`.

### 6.2 Route Protection & Role Enforcement Architecture
 Masarak uses **three layers of defense**:
1. **Edge Middleware (`src/middleware.ts` + `src/lib/supabase/middleware.ts` + `src/proxy.ts`):**
   - `PROTECTED_ROUTE_PREFIXES`: `["/account", "/customer", "/profile", "/workspace", "/provider", "/admin", "/dashboard"]`. Unauthenticated requests redirect to `/[locale]/login?next=<pathname>`.
   - `GUEST_ONLY_AUTH_ROUTES`: `["/login", "/register", "/forgot-password"]`. Authenticated requests redirect to `sanitizeRedirectPath(next, "/account")`.
   - `handleAdminProxy` (`src/proxy.ts`): Intercepts `/admin` and `/admin/*`, verifies `supabase.auth.getUser()`, queries both `public.profiles` (`role, is_active`) and `public.admin_roles` (`id, is_active`), and redirects non-admins to `/[locale]/account?error=admin_access_denied`.
2. **Server Component & Server Action Guards:**
   - Every protected page and mutation calls `requireAuthenticatedUser()`, `requireAuthenticatedAccountContext()`, or `requireAdminAccess()` (`src/features/admin/lib/admin-permissions.ts`) on the server and derives the actor's identity strictly from `supabase.auth.getUser()`.
3. **Database RLS & Trigger Guards:**
   - Every table has Row Level Security enabled, plus `BEFORE UPDATE` triggers (`protect_profile_privileged_columns`, `protect_provider_privileged_columns`, `protect_qualification_privileged_columns`, `guard_admin_role_assignment`) that block privilege escalation even if a user calls the Supabase REST API directly with their JWT.

### 6.3 How a Regular User Becomes a Service Provider (Unified Account)
- There is **no separate provider registration or `role = 'provider'` enum value**. A user's `profiles.role` remains `'user'`.
- Any signed-in user navigates to `/[locale]/workspace/profile` (via the *"Become a Provider"* CTA in the header, user menu, homepage, or customer dashboard) and submits `ProviderProfileForm` (`upsertProviderProfileAction`), which inserts a row into `public.provider_profiles` with `user_id = user.id` and `is_published = false`.
- Once the 6 completeness criteria are met (display name, headline, bio, primary category, ≥1 skill, city) totaling 100%, the user can toggle `is_published = true` (`toggleProviderStatusAction`), making their profile publicly discoverable while continuing to use the same account as a customer.

### 6.4 Security Weaknesses & Authorization Gaps Identified
1. **Unapplied `admin_roles` & `admin_audit_logs` Migrations on Connected Remote DB**: Because `024` and `025` have not been applied to the remote Supabase database, `src/proxy.ts` and `requireAdminAccess()` receive a PostgREST 404 when querying `admin_roles` (they still succeed if `profiles.role === 'admin'` because the queries run in `Promise.all` and fall back to `isProfileAdmin`), and `admin_audit_logs` inserts in `updateUserAccountStatusAction` silently fail or fall back when the table is missing.
2. **Client-Callable Notification Creation Actions (`src/features/notifications/actions/notification-actions.ts`)**:
   - `createNotificationAction`, `notifyNewRequestReceivedAction`, and `notifyRequestStatusChangedAction` are exported from a `"use server"` file! Because every exported function in a `"use server"` file becomes a public POST endpoint in Next.js, any authenticated request participant could invoke `createNotificationAction` directly with arbitrary `title`/`message` strings for a counterparty.
   - Even more importantly, **PostgreSQL trigger `trg_service_requests_notify` (`20261110000020_create_notifications.sql`) already inserts notifications automatically inside the database transaction** whenever `service_requests` is inserted or its `status` changes! The exported notification creation server actions are redundant and should not be exposed as public `"use server"` exports.
3. **Unused Legacy Admin Category Actions (`src/features/categories/actions.ts`)**:
   - `src/features/categories/actions.ts` is a `"use server"` module from T-009 exporting `createCategoryAdminAction`, `updateCategoryAdminAction`, `deleteCategoryAdminAction`, etc., which were superseded in T-026 by `src/features/admin/categories/actions/category-actions.ts`. Although guarded by `requirePlatformRole(["admin"])`, keeping duplicate `"use server"` endpoints increases attack surface and maintenance confusion.

---

## 7. Main User Workflows

Every workflow below is traced directly from the implemented React UI components through Next.js Server Actions / Route Handlers down to PostgreSQL tables, RLS policies, and database triggers.

### Workflow 1: New User (Registration → Login → Profile Creation → Using the Platform)
- **Actual Steps:**
  1. Visitor opens `/[locale]/register` (`src/app/[locale]/(auth)/register/page.tsx`) and fills `RegisterForm` (`src/features/authentication/components/register-form.tsx`).
  2. Client validates via `createRegisterSchema` (Zod) and invokes `registerAction` (`src/features/authentication/actions.ts`).
  3. `registerAction` calls `supabase.auth.signUp()`. Inside PostgreSQL, trigger `on_auth_user_created` executes `public.handle_new_auth_user()`, inserting a `1:1` row into `public.profiles` (`full_name`, `preferred_locale`, `role = 'user'`, `is_active = true`, `account_status = 'active'`).
  4. If email confirmation is active in Supabase Auth, user clicks the link routed to `/[locale]/auth/callback` (`src/app/[locale]/(auth)/auth/callback/route.ts`), which calls `exchangeCodeForSession` / `verifyOtp` and redirects to `/[locale]/account`. Otherwise, user signs in at `/[locale]/login` (`LoginForm` → `loginAction`).
  5. User opens `/[locale]/profile/edit` (`src/app/[locale]/(customer)/profile/edit/page.tsx` → `ProfileEditForm`), uploads an avatar (`uploadProfileAvatarAction` → `avatars` bucket), edits phone/city/area/bio and privacy switches (`isPhoneVisible`, `isEmailVisible`), and saves via `updateUserProfileAction`.
- **Database Tables & Storage Involved:** `auth.users`, `public.profiles`, `public.locations`, `storage.objects` (`avatars` bucket).
- **Server Actions / Endpoints:** `registerAction`, `loginAction`, `GET /[locale]/auth/callback`, `updateUserProfileAction`, `uploadProfileAvatarAction`, `removeProfileAvatarAction`.
- **Notifications Triggered:** None (Supabase Auth transactional confirmation email only).
- **Missing or Broken Steps:**
  - When replacing an avatar in `uploadProfileAvatarAction` (`src/features/users/actions.ts:327`), the previous avatar file in `avatars` storage is not deleted (only `removeProfileAvatarAction` removes the old file).
  - Post-login default redirect lands on `/[locale]/account` (legacy T-006 workspace) rather than `/[locale]/customer/dashboard` (T-021 dashboard).

### Workflow 2: Becoming a Service Provider (Existing Account → Profile Creation → Qualifications → Publishing)
- **Actual Steps:**
  1. Signed-in user clicks *"Become a Provider"* / *"Activate Provider Profile"* from `/[locale]`, `/account`, `/customer/dashboard`, or `/workspace`, landing on `/[locale]/workspace/profile` (`src/app/[locale]/(provider)/workspace/profile/page.tsx`).
  2. User completes `ProviderProfileForm` (`src/features/providers/components/provider-profile-form.tsx`): display name, custom URL slug (or auto-generated slug), Arabic/English headline & bio, primary category, specialization, skills tags (up to 25), years of experience, experience summary, city, area, delivery preference (`in_person`, `remote`, `both`), `isAvailable`, and `isPublished`.
  3. Submitting calls `upsertProviderProfileAction` (`src/features/providers/actions.ts`). The server computes `calculateProviderCompletion()` (6 required fields: display name, headline, bio, primary category, ≥1 skill, city = 100%). If `isPublished === true` while completion < 100%, the action rejects publication with `PROVIDER_INCOMPLETE_FOR_PUBLISH`.
  4. On the same page, user adds academic/professional qualifications via `ProviderQualificationsManager` (`src/features/providers/components/provider-qualifications-manager.tsx` → `addQualificationAction`), uploading an optional PDF/JPEG/PNG/WebP credential up to 5 MB into the private `provider-documents` bucket (`${user.id}/qualifications/...`).
  5. Once profile completion reaches 100%, user toggles `isPublished` on `/workspace` (`ProviderWorkspaceDashboard` → `toggleProviderStatusAction`) or inside `ProviderProfileForm`.
- **Database Tables & Storage Involved:** `public.provider_profiles`, `public.qualifications`, `public.categories`, `public.locations`, `storage.objects` (`provider-documents` private bucket).
- **Server Actions:** `upsertProviderProfileAction`, `toggleProviderStatusAction`, `addQualificationAction`, `deleteQualificationAction`.
- **Notifications Triggered:** None.
- **Missing or Broken Steps:**
  - Newly added qualifications default to `verification_status = 'pending'`, and `provider_profiles.verification_status` defaults to `'unverified'`, **but there is no Admin UI to review `provider-documents` or approve provider/qualification verification badges** (listed as *"Upcoming"* on `/admin/dashboard`).

### Workflow 3: Publishing a Service (Creating a Service → Category → Pricing → Image Upload → Publishing)
- **Actual Steps:**
  1. Provider opens `/[locale]/provider/services/new` (`src/app/[locale]/(provider)/provider/services/new/page.tsx`) and fills `ServiceForm` (`src/features/services/components/service-form.tsx`).
  2. Selects parent category (`categories`) and optional filtered subcategory (`subcategories`), enters Arabic title/description (required) and English title/description (optional), chooses pricing model (`fixed`, `hourly`, `starting_at`, `custom_quote`), enters price amount in `YER` (required except for `custom_quote`) and optional pricing unit, selects delivery type (`in_person`, `remote`, `both`) and city/area, uploads an optional cover image (≤5 MB), and sets status (`draft`, `published`, or `inactive`).
  3. Submitting invokes `createServiceAction` (`src/features/services/actions.ts`), which verifies the caller owns a `provider_profiles` record, validates that `subcategory_id` belongs to `category_id`, uploads the cover image to the `service-images` bucket, generates a unique slug, and inserts into `public.services`.
  4. PostgreSQL trigger `trg_services_sync_publication_status` (`sync_service_publication_status()`) automatically sets `is_active = (status = 'published')`.
  5. Provider manages existing services at `/[locale]/provider/services` (`ProviderServicesManager`), toggling `published`/`draft`/`inactive` via `updateServiceStatusAction`, editing at `/provider/services/[id]/edit` (`updateServiceAction`), or deleting via `deleteServiceAction`.
- **Database Tables & Storage Involved:** `public.services`, `public.provider_profiles`, `public.categories`, `public.subcategories`, `public.locations`, `storage.objects` (`service-images` bucket).
- **Server Actions:** `createServiceAction`, `updateServiceAction`, `updateServiceStatusAction`, `deleteServiceAction`.
- **Notifications Triggered:** None.
- **Missing or Broken Steps:**
  - If a provider publishes a service (`services.status = 'published'`) while their provider profile is still a draft (`provider_profiles.is_published = false`), the service is marked `published` in `/provider/services` without warning that it will remain hidden from public search/directories until `provider_profiles.is_published` is also set to `true`.

### Workflow 4: Finding a Service (Homepage → Search → Filters → Provider Profile → Service Details)
- **Actual Steps:**
  1. Visitor opens `/[locale]` (`src/app/[locale]/page.tsx`). `getHomeLandingDataAction` loads real active categories, search suggestion chips, and up to 6 published providers.
  2. Visitor selects a scope tab (`All Marketplace`, `Services`, `Providers`) in `SearchSection`, types a keyword in `SearchBar`, and presses Enter (or clicks a category card / specialization chip), navigating to `/[locale]/search?q=...` (`src/app/[locale]/(public)/search/page.tsx`).
  3. `SearchPage` parses URL parameters (`parseSearchFiltersFromRawParams`), fetches filter options (`getSearchFilterOptions`) and results (`executeMarketplaceSearch` in `src/features/search/queries.ts`), and renders `UnifiedSearchView`.
  4. Visitor refines filters in `SearchFilterPanel` (desktop sidebar) or `SearchFilterDrawer` (mobile modal): category, subcategory, city, area, delivery type, pricing model, price range, minimum years of experience, minimum rating, verified-only, and sort order.
  5. Clicking a provider result opens `/[locale]/providers/[slug]` (`PublicProviderProfilePage` → `PublicProviderProfile`). Clicking a service card on the provider profile or in search results opens `/[locale]/services/[id]` (`PublicServiceDetailPage` → `PublicServiceDetail`).
- **Database Tables & Views Involved:** `public.services`, `public.provider_profiles`, `public.public_profiles`, `public.profiles`, `public.categories`, `public.subcategories`, `public.qualifications`, `public.portfolio_items`, `public.reviews`.
- **Server Queries / Actions:** `getHomeLandingDataAction`, `executeMarketplaceSearch`, `getSearchFilterOptions`, `getPublicProvidersDirectory`, `getPublicProviderProfileBySlug`, `getPublicServicesDirectory`, `getPublicServiceDetailById`.
- **Notifications Triggered:** None.
- **Missing or Broken Steps:**
  - **In-memory post-filtering & pagination limit in search (`src/features/search/queries.ts`):** `executeMarketplaceSearch` fetches up to `120` rows from PostgreSQL and performs keyword scoring, rating filtering, and pagination in Node.js memory rather than SQL `OFFSET`/`LIMIT`.
  - **Public contact details suppressed by `profiles` RLS:** As documented in Section 5.5, `getPublicProviderProfileBySlug` and `getPublicServiceDetailById` query `public.profiles` for `phone` and `contact_email`, which returns `null` for non-owner/non-staff visitors due to `profiles_select_own_or_staff` RLS.

### Workflow 5: Requesting a Service (Customer Selects Service → Submits Request → Provider Receives Notification)
- **Actual Steps:**
  1. On `/[locale]/services/[id]` (or a single-service provider profile), customer clicks **Request This Service** (`RequestServiceButton` in `src/features/services/components/request-service-button.tsx`), which navigates to `/[locale]/customer/requests/new?serviceId=<uuid>` (`src/app/[locale]/customer/requests/new/page.tsx`).
  2. If unauthenticated, middleware redirects to `/[locale]/login?next=/customer/requests/new` (Note: the query string `?serviceId=...` is stripped by `request.nextUrl.pathname` in `src/lib/supabase/middleware.ts:169` — see Missing/Broken Steps below!).
  3. Once authenticated on `/customer/requests/new?serviceId=<uuid>`, `getServiceRequestInitData` loads the service, provider profile, and customer profile. Guard checks block suspended accounts, self-requests (`provider.user_id === user.id`), and unavailable providers (`!provider.is_available`).
  4. Customer fills `RequestForm` (`src/features/requests/components/request-form.tsx`): delivery mode (`in_person` or `remote`), location (required when `in_person` or `both`, pre-filled from customer profile city/area), and project description (10–3000 chars), then clicks **Send Service Request**.
  5. `createServiceRequestAction` (`src/features/requests/actions/request-actions.ts`) validates inputs (`validateCreateServiceRequestInput`), checks for duplicate pending requests within 2 minutes, and inserts into `public.service_requests` (`status = 'pending'`).
  6. Inside PostgreSQL, three triggers fire automatically:
     - `BEFORE INSERT`: `trg_service_requests_check_eligibility` (`check_service_request_eligibility`) verifies active/published service & provider, non-self request, and non-suspended accounts.
     - `AFTER INSERT`: `trg_service_requests_record_history` (`record_service_request_status_history`) inserts the initial row (`previous_status = NULL, new_status = 'pending'`) into `public.request_status_history`.
     - `AFTER INSERT`: `trg_service_requests_notify` (`handle_service_request_notification`) inserts a bilingual `request_received` notification for the provider's `user_id` into `public.notifications`.
  7. UI switches to `RequestConfirmation` (`src/features/requests/components/request-confirmation.tsx`) showing the request summary and link to `/customer/requests`.
- **Database Tables Involved:** `public.service_requests`, `public.request_status_history`, `public.notifications`, `public.services`, `public.provider_profiles`, `public.profiles`.
- **Server Actions:** `getServiceRequestInitData`, `createServiceRequestAction`.
- **Notifications Triggered:** `request_received` row inserted into `public.notifications` for the provider by PostgreSQL trigger `trg_service_requests_notify`.
- **Missing or Broken Steps:**
  - **Guest redirect loses `?serviceId=<uuid>` query parameter (`src/lib/supabase/middleware.ts:169`):** When a guest clicks **Request This Service** (`/en/customer/requests/new?serviceId=abc`), middleware sets `loginUrl.searchParams.set("next", pathnameWithoutLocale)` using only `pathnameWithoutLocale` (`/customer/requests/new`) without `request.nextUrl.search`! After logging in, the customer is redirected to `/en/customer/requests/new` **without** `?serviceId=...`, which shows the *"Service Not Found"* empty state instead of the service they clicked.

### Workflow 6: Managing a Request (Provider Reviews → Accepts/Rejects → Starts Work → Completes → Customer Updates)
- **Actual Steps:**
  1. Provider sees the unread badge on `NotificationBell` in the header or opens `/[locale]/provider/requests` (`src/app/[locale]/provider/requests/page.tsx`) and clicks a request to open `/[locale]/provider/requests/[id]` (`RequestDetails`).
  2. `RequestActions` (`src/features/requests/components/request-actions.tsx`) renders valid next-state buttons based on `ALLOWED_STATUS_TRANSITIONS[role][currentStatus]` (`src/types/request-status.ts`):
     - When `pending`: Provider sees **Accept Request** (`accepted`) and **Reject Request** (`rejected`, with confirmation dialog); Customer sees **Cancel Request** (`cancelled`, with confirmation dialog).
     - When `accepted`: Provider sees **Start Work (In Progress)** (`in_progress`).
     - When `in_progress`: Provider sees **Mark as Completed** (`completed`, with confirmation dialog).
     - When `completed`, `rejected`, or `cancelled`: Terminal status notice shown; no further transitions allowed.
  3. Clicking an action invokes `updateRequestStatusAction` (or wrappers `acceptProviderRequestAction`, `rejectProviderRequestAction`, `startProviderRequestProgressAction`, `completeProviderRequestAction`, `cancelCustomerRequestAction` in `src/features/requests/actions/request-status-actions.ts`).
  4. Server validates actor role and transition rules, then updates `public.service_requests.status`.
  5. Inside PostgreSQL:
     - `BEFORE UPDATE`: `trg_service_requests_validate_status_transition` enforces the state machine and role ownership.
     - `AFTER UPDATE`: `trg_service_requests_record_history` appends a row to `public.request_status_history`.
     - `AFTER UPDATE`: `trg_service_requests_notify` inserts a notification (`request_accepted`, `request_rejected`, `request_in_progress`, `request_completed`, or `request_cancelled`) into `public.notifications` for the counterparty.
  6. `RequestDetails` optimistically updates local state (`onStatusUpdated`), refreshes `RequestStatusTimeline`, and (for the provider when status is `accepted`, `in_progress`, or `completed`) unlocks `RequestContactSummary`.
- **Database Tables Involved:** `public.service_requests`, `public.request_status_history`, `public.notifications`, `public.provider_profiles`, `public.profiles`.
- **Server Actions:** `updateRequestStatusAction`, `acceptProviderRequestAction`, `rejectProviderRequestAction`, `startProviderRequestProgressAction`, `completeProviderRequestAction`, `cancelCustomerRequestAction`, `getRequestStatusHistoryAction`.
- **Notifications Triggered:** `request_accepted`, `request_rejected`, `request_in_progress`, `request_completed` (to customer); `request_cancelled` (to provider).
- **Missing or Broken Steps:**
  - Customer phone/email on `RequestContactSummary` is blocked by `profiles_select_own_or_staff` RLS when the provider queries `profiles` (even after accepting the request and even if the customer enabled `is_phone_visible = true`).

### Workflow 7: Reviewing a Service (Completed Request → Customer Submits Rating → Review Appears on Provider Profile)
- **Actual Steps:**
  1. **Database & Server Action Layer (Implemented):**
     - `public.reviews` table and trigger `check_review_eligibility` (`20261110000017_create_reviews.sql` + `20261110000018_create_service_requests.sql`) require `status = 'completed'` on the linked `service_requests` row, verify customer ownership, prevent self-reviews, and enforce one review per request (`UNIQUE(service_request_id)`).
     - `src/features/reviews/actions/review-actions.ts` implements `createReviewAction`, `updateReviewAction`, `deleteReviewAction`, `getProviderReviews`, and `getProviderReviewSummary`.
     - `src/features/reviews/components/review-form.tsx` (`ReviewForm`) and `src/features/providers/components/provider-reviews.tsx` (`ProviderReviews`) implement the 1–5 star radio selector, comment textarea, and *"Write a Review"* modal dialog.
  2. **UI Layer (BROKEN / DISCONNECTED):**
     - Neither `src/app/[locale]/customer/requests/[id]/page.tsx` (`RequestDetails`), nor `src/app/[locale]/(public)/providers/[slug]/page.tsx` (`PublicProviderProfile`), nor any other page in `src/app/` imports `ProviderReviews` or `ReviewForm`!
     - `PublicProviderProfile` (`src/features/providers/components/public-provider-profile.tsx:713-815`) renders existing rows from `public.reviews` read-only, **with no "Write a Review" button anywhere in the active application UI**.
- **Database Tables Involved:** `public.reviews`, `public.service_requests`, `public.provider_profiles`, `public.profiles`.
- **Server Actions:** `createReviewAction`, `updateReviewAction`, `deleteReviewAction` (**unmounted/unreachable from UI**).
- **Notifications Triggered:** None (even though `chk_notifications_type` includes `'review_received'`, no trigger or action creates a `review_received` notification).
- **Missing or Broken Steps:**
  - **Critical Gap:** Customers have **no UI button or form** on `/customer/requests/[id]` or `/providers/[slug]` to submit a review after a request is marked `completed` because `ProviderReviews` and `ReviewForm` were never mounted into `PublicProviderProfile` or `RequestDetails`.

### Workflow 8: Admin Management (Admin Login → Managing Users → Managing Categories → Platform Data)
- **Actual Steps:**
  1. Administrator signs in at `/[locale]/login` and navigates to `/[locale]/admin` (or clicks **Admin Console** in `UserMenu`).
  2. `src/proxy.ts` (`handleAdminProxy`) and `AdminRootLayout` (`src/app/[locale]/admin/layout.tsx` → `requireAdminAccess()`) verify `supabase.auth.getUser()` and check `profiles.role === 'admin'` or `admin_roles.is_active === true`.
  3. `/[locale]/admin/dashboard` (`AdminOverview`) calls `getAdminOverviewStatsAction` to display live counts from `profiles`, `provider_profiles`, `services`, `service_requests`, and `reviews`.
  4. At `/[locale]/admin/users` (`UserTable` → `listAdminUsersAction`) and `/[locale]/admin/users/[id]` (`UserDetails` → `getAdminUserDetailAction`), admin searches/filters accounts and suspends or reactivates non-admin users via `UserStatusControl` → `updateUserAccountStatusAction` (calling `admin_set_user_account_status` RPC with fallback to direct `profiles` update + `admin_audit_logs` insert).
  5. At `/[locale]/admin/categories` (`CategoryTable`, `CategoryForm`, `SubcategoryManager`), admin creates/edits bilingual categories and subcategories, toggles `is_active`, and—when deleting a category referenced by existing services or providers—uses the **Reassign Services** modal (`reassignCategoryServicesAction`) before `deleteAdminCategoryAction`.
- **Database Tables & RPCs Involved:** `public.profiles`, `public.admin_roles`, `public.admin_audit_logs`, `public.provider_profiles`, `public.categories`, `public.subcategories`, `public.services`, `public.service_requests`, `public.reviews`; RPCs `admin_list_users`, `admin_get_user_detail`, `admin_set_user_account_status`.
- **Server Actions:** `getAdminOverviewStatsAction`, `verifyAdminAccessAction`, `listAdminUsersAction`, `getAdminUserDetailAction`, `updateUserAccountStatusAction`, `getAdminCategoriesOverviewAction`, `createAdminCategoryAction`, `updateAdminCategoryAction`, `toggleCategoryActiveStatusAction`, `reassignCategoryServicesAction`, `deleteAdminCategoryAction`, `createAdminSubcategoryAction`, `updateAdminSubcategoryAction`, `toggleSubcategoryActiveStatusAction`, `deleteAdminSubcategoryAction`.
- **Notifications Triggered:** None.
- **Missing or Broken Steps:**
  - Migrations `024`/`20261110000024_admin_roles.sql` and `025_user_account_status.sql` have **not yet been applied to the connected remote Supabase database**, so `admin_roles`, `admin_audit_logs`, and the 3 `admin_*` RPCs do not exist on that remote instance yet (the TypeScript actions gracefully fall back to direct `profiles` queries for listing/updating `is_active`, but audit logging and `account_status` column updates require migration `025` to be applied).
  - There is **no Admin UI** to verify/approve provider profiles (`provider_profiles.verification_status`) or qualifications (`qualifications.verification_status`), even though the database schema and public badges support verification.

---

## 8. UI/UX and Design Audit

### 8.1 Visual Identity, Typography & Color System
- **Brand Palette ("Warm Earth"):** Defined in `src/styles/globals.css` and `src/config/theme.ts` using OKLCH CSS variables across both Light (`#FAF6F0` warm cream background, `#362B28` espresso ink foreground, `#8D735B` warm taupe primary, `#8C4F3E` terracotta brand accent, `#D9A74A` ochre highlight) and Dark (`#181311` background, `#F3ECE4` foreground, `#B89B7E` primary, `#C86D55` brand) themes.
- **Color Discipline:** Components consistently use semantic Tailwind tokens (`bg-background`, `bg-surface`, `bg-card`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `bg-brand`, `bg-success-subtle`, `bg-warning-subtle`, `bg-destructive-subtle`). No stray default Tailwind blue/indigo SaaS colors leak into product views.
- **Typography (`Lemonada`):** Self-hosted variable WOFF2 subsets (`/fonts/lemonada-arabic.woff2` and `/fonts/lemonada-latin.woff2`) preloaded in `src/app/[locale]/layout.tsx` and bound to `--font-lemonada`. Because Lemonada has generous vertical metrics, `globals.css` sets comfortable line heights (`1.75` body, `1.35` headings) and resets `letter-spacing: 0 !important` for `html[dir="rtl"] *` so Arabic cursive ligatures never fracture.

### 8.2 Arabic RTL & English LTR Support
- `src/app/[locale]/layout.tsx` sets `<html lang={locale} dir={direction}>` on the server, and `ThemeProvider` updates `document.documentElement.lang` and `dir` on client locale transitions.
- Layouts and components use CSS logical properties (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `border-s-2`) and directional icon mirroring (`rtl:rotate-180` on arrows/send icons).
- Phone numbers, email addresses, and URLs are wrapped in `dir="ltr"` with `font-mono` / `tabular-nums` so `+967` prefixes and `@domain` strings do not invert in Arabic RTL.

### 8.3 Responsive Behavior (Desktop, Tablet, Mobile)
- Verified via Playwright across both `1280×800` (Desktop Chrome) and `393×851` (Pixel 5 Mobile) on `/ar` and `/en` with **zero horizontal overflow** (`scrollWidth - clientWidth <= 1px`).
- Search filters collapse from a sticky desktop sidebar (`SearchFilterPanel`) into a slide-over modal drawer (`SearchFilterDrawer`) on mobile.
- Navigation collapses from desktop `MainNavigation` into `MobileNavigation` (slide-over drawer with customer/provider workspace sections and language/theme switches).

### 8.4 Forms, States, Accessibility & Animation
- **Forms & Validation Feedback:** Auth, personal profile, provider profile, and service forms provide inline field-level `aria-invalid`, `aria-describedby`, and `role="alert"` error messages, character counters, and disabled loading buttons (`isLoading`).
- **Loading, Empty, Error & Success States:**
  - Dedicated `loading.tsx` skeletons exist on `/search`, `/providers`, `/providers/[slug]`, and `/services/[id]` (missing on `/services`, `/categories`, `/customer/*`, `/provider/*`, and `/admin/*`).
  - Dedicated `error.tsx` boundaries exist on `/search`, `/providers`, `/providers/[slug]`, and `/services/[id]`.
  - Every directory and dashboard has a designed empty state with actionable CTAs (never fabricated placeholder rows).
- **Accessibility & Reduced Motion:**
  - `<MotionConfig reducedMotion="user">` in `ThemeProvider`, SSR-safe `<motion.div>` in `src/components/shared/motion-primitives.tsx`, and `.motion-reduce-visible` in `globals.css` ensure content renders immediately at `opacity: 1` when `prefers-reduced-motion: reduce` is active.
  - **Accessibility Gaps Found:**
    1. **No "Skip to main content" link** in `src/app/[locale]/layout.tsx` or `PublicHeader` / `DashboardHeader`.
    2. **Raw `<img>` tags instead of `next/image`:** Cover images, portfolio images, and avatars use raw `<img>` with `eslint-disable-next-line @next/next/no-img-element` (`PublicServiceDetail`, `ServiceCard`, `PortfolioCard`, `ProviderPortfolio`, `AvatarUploadField`), missing automatic WebP/AVIF resizing and `sizes`/`srcset` optimization.

### 8.5 UI/UX Inconsistencies & Confusing Flows Identified
1. **Two Competing Customer Home Screens (`/account` vs `/customer/dashboard`)**:
   - Logging in redirects to `/[locale]/account` (`src/app/[locale]/(customer)/account/page.tsx`), whereas the header and sidebar link to `/[locale]/customer/dashboard` (`src/app/[locale]/customer/dashboard/page.tsx`). Both pages show profile completion and quick actions with slightly different layouts.
2. **Two Competing Provider Home Screens (`/workspace` vs `/provider/dashboard`)**:
   - *"Become a Provider"* and *"Provider Workspace"* links in some places point to `/[locale]/workspace` (`ProviderWorkspaceDashboard`), while the dashboard sidebar and header point to `/[locale]/provider/dashboard` (`ProviderDashboard`). Availability and publication toggles exist on `/workspace` and `/workspace/profile`, but **not** on `/provider/dashboard`.
3. **Disconnected Review UI on Completed Requests**:
   - When a customer views a `completed` request on `/[locale]/customer/requests/[id]` or visits `/[locale]/providers/[slug]`, there is no *"Write a Review"* button even though the review components and translations exist in `src/features/reviews/`.

---

## 9. Functionality and Implementation Status

| Feature | Implemented | Connected to Database | Tested | Issues |
|---|---|---|---|---|
| **Authentication** | **Yes** | **Yes** (Supabase Auth + `public.profiles`) | **Yes** (Playwright `auth.spec.ts` public + guest redirects; signed-in test skipped without `E2E_CUSTOMER_*`) | Post-login redirects to legacy `/account` instead of `/customer/dashboard`; guest redirect strips `?serviceId=...` query string in middleware. |
| **User Profiles** | **Yes** | **Yes** (`public.profiles`, `public.locations`, `avatars` bucket) | **Partial** (Route guard tested; form edit skipped without credentials) | Replacing an avatar does not delete the previous file from the `avatars` bucket. |
| **Provider Profiles** | **Yes** | **Yes** (`public.provider_profiles`, `public.qualifications`, `provider-documents` bucket) | **Partial** (Route guard tested; editor skipped without credentials) | Duplicate workspace hubs (`/workspace` vs `/provider/dashboard`); no Admin UI to approve `verification_status`. |
| **Categories** | **Yes** | **Yes** (`public.categories`, `public.subcategories` — 5 categories & 21 subcategories live) | **Yes** (Playwright `provider-discovery.spec.ts`, `accessibility-responsive.spec.ts`) | Duplicate unused server action file `src/features/categories/actions.ts` alongside `src/features/admin/categories/actions/category-actions.ts`. |
| **Services** | **Yes** | **Yes** (`public.services`, `service-images` bucket) | **Yes** (Directory & 404 resilience tested in `service-details.spec.ts`; detail view skipped as 0 published services exist in remote DB) | Publishing a service while the provider's profile is unpublished gives no warning that the service remains publicly invisible. |
| **Search** | **Yes** | **Yes** (`services`, `provider_profiles`, `categories`, `subcategories`, `public_profiles`, `reviews`) | **Yes** (Playwright `provider-discovery.spec.ts`) | Fetches up to 120 rows per table and scores/paginates in Node.js memory rather than SQL pagination. |
| **Filters** | **Yes** | **Yes** (Category, subcategory, city, area, delivery, pricing model, price range, experience, rating, verified) | **Yes** (URL state & search view verified in E2E) | Rating and keyword relevance filters run in application memory after the initial 120-row DB query. |
| **Provider Discovery** | **Yes** | **Yes** (`provider_profiles`, `public_profiles`, `categories`, `services`, `reviews`) | **Yes** (Playwright `provider-discovery.spec.ts`) | None on directory; `0` published providers currently seeded in connected remote DB. |
| **Portfolio** | **Partial** | **Yes** (`public.portfolio_items`, `portfolio` bucket) | **Partial** (Guard tested; CRUD skipped without `E2E_PROVIDER_*`) | Provider CRUD at `/provider/portfolio` works, and `PublicProviderProfile` renders portfolio items inline, but `src/features/providers/components/provider-portfolio.tsx` (`ProviderPortfolio`) is unused dead code. |
| **Service Requests** | **Yes** | **Yes** (`public.service_requests`, `public.request_status_history`) | **Partial** (Guest guards tested; full lifecycle skipped without `E2E_ALLOW_WRITES=1`) | Guest redirect from `/customer/requests/new?serviceId=...` drops the `serviceId` query parameter on login redirect. |
| **Request Status Management** | **Yes** | **Yes** (`service_requests`, `request_status_history` + DB state-machine trigger) | **Partial** (Code & DB triggers complete; E2E write flow skipped without credentials) | `src/features/requests/actions/request-status-actions.ts` and `request-actions.ts` duplicate status normalization helpers. |
| **Notifications** | **Yes** | **Yes** (`public.notifications` + `trg_service_requests_notify` DB trigger) | **Partial** (Guest check passed; bell interaction skipped without credentials) | `createNotificationAction`, `notifyNewRequestReceivedAction`, and `notifyRequestStatusChangedAction` are unnecessarily exported as public `"use server"` endpoints even though the DB trigger already creates notifications. |
| **Reviews** | **Partial** | **Partial** (Read queries connected on `/providers/[slug]`; write actions in `src/features/reviews/*` are **not mounted in UI**) | **No** (Write flow cannot be reached in UI because `ProviderReviews`/`ReviewForm` are never imported by any page) | **Major gap:** `src/features/reviews/*` and `src/features/providers/components/provider-reviews.tsx` are completely unreferenced by `public-provider-profile.tsx` and `request-details.tsx`. |
| **Customer Dashboard** | **Yes** | **Yes** (`profiles`, `service_requests`) | **Partial** (Guest guard passed; authenticated view skipped without credentials) | Overlaps with legacy `/account` page (`src/app/[locale]/(customer)/account/page.tsx`). |
| **Provider Dashboard** | **Yes** | **Yes** (`profiles`, `provider_profiles`, `services`, `portfolio_items`, `service_requests`) | **Partial** (Guest guard passed; authenticated view skipped without credentials) | Overlaps with legacy `/workspace` page (`src/app/[locale]/(provider)/workspace/page.tsx`). |
| **Admin Dashboard** | **Yes** | **Yes** (`profiles`, `provider_profiles`, `services`, `service_requests`, `reviews`) | **Partial** (Guest redirects passed; admin login skipped without `E2E_ADMIN_*`) | Displays 5 *"Upcoming"* placeholder cards for unbuilt admin modules (Provider Verification, Services Moderation, Disputes, Reviews Moderation, Settings). |
| **User Management** | **Yes** | **Partial** (Code & fallback queries work; `024` `admin_roles` & `025` `admin_audit_logs` migrations are **not yet applied** on the connected remote DB) | **Partial** (Guest redirects passed; admin mutations skipped without `E2E_ADMIN_*`) | Must apply `20261110000024_admin_roles.sql` and `025_user_account_status.sql` to the remote Supabase project for RPCs and audit logging to persist. |
| **Contact Information** | **Yes** | **Partial** (Reads `phone`, `contact_email`, `is_phone_visible`, `is_email_visible` from `public.profiles`) | **Yes** (28 unit assertions in `verify_contact_visibility.mts` + E2E link format checks) | `profiles_select_own_or_staff` RLS policy blocks non-owner/non-staff sessions from reading another user's `profiles` row, so even opted-in public phone/WhatsApp/email stay hidden from external visitors. |
| **Internationalization** | **Yes** | **Yes** (Bilingual columns `_ar`/`_en` in DB + `messages/ar.json` & `messages/en.json` with 2,039 lines each) | **Yes** (Playwright desktop & mobile tests across `/ar` RTL and `/en` LTR) | `src/lib/i18n/index.ts` and `src/types/i18n.ts` are unused files (actual types live in `src/types/index.ts` and config in `src/lib/i18n/routing.ts`). |

---

## 10. Code Quality and Technical Debt

### 10.1 Unused / Unreachable Source Files (13 Verified Files)
Graph reachability analysis from all `src/app/**` entrypoints, `src/middleware.ts`, and `next.config.ts` confirmed that the following **13 files in `src/` are never imported by any active route**:
1. `src/components/layout/public-header.tsx` (`91` lines) — superseded by `src/components/layouts/public-header.tsx` (`108` lines).
2. `src/components/layout/public-footer.tsx` (`21` lines) — superseded by `src/components/layouts/public-footer.tsx` (`179` lines).
3. `src/features/providers/components/provider-portfolio.tsx` (`154` lines) — built in T-016 to replace the inline portfolio section in `public-provider-profile.tsx`, but never mounted.
4. `src/features/providers/components/provider-reviews.tsx` (`245` lines) — built in T-017 to provide interactive review creation/editing/deletion on `public-provider-profile.tsx`, but never mounted.
5. `src/features/reviews/actions/review-actions.ts` (`587` lines) — only imported by the unmounted `provider-reviews.tsx` and `review-form.tsx`.
6. `src/features/reviews/components/review-form.tsx` (`242` lines) — only imported by the unmounted `provider-reviews.tsx`.
7. `src/features/reviews/components/review-list.tsx` (`75` lines) — only imported by the unmounted `provider-reviews.tsx`.
8. `src/features/reviews/components/review-card.tsx` (`167` lines) — only imported by `review-list.tsx`.
9. `src/features/reviews/components/review-summary.tsx` (`104` lines) — never imported anywhere in the project.
10. `src/features/reviews/lib/review-validation.ts` (`115` lines) — only imported by `review-actions.ts` and `review-form.tsx`.
11. `src/types/review.ts` (`56` lines) — only imported by the unmounted review files.
12. `src/lib/i18n/index.ts` (`14` lines) — never imported (files import directly from `@/lib/i18n/routing` or `@/lib/i18n/navigation`).
13. `src/types/i18n.ts` (`37` lines) — never imported (`Locale` and `Direction` are defined in `src/types/index.ts`).

*(In addition, all 8 exported server actions in `src/features/categories/actions.ts` (`539` lines) are only re-exported by `src/features/categories/index.ts` and never called by any component, having been replaced by `src/features/admin/categories/actions/category-actions.ts`).*

### 10.2 Duplicated Components, Layouts & Logic
1. **Two Language Switcher Components:**
   - `src/components/navigation/language-switcher.tsx` (`96` lines, DropdownMenu implementation used by `PublicHeader`, `DashboardHeader`, `AdminHeader`) vs. `src/components/shared/language-switcher.tsx` (`84` lines, single toggle button used only by `DesignSystemShowcase`).
2. **Duplicated App Router Layout Files:**
   - `src/app/[locale]/(customer)/layout.tsx` (`62` lines) and `src/app/[locale]/customer/layout.tsx` (`62` lines) are near-identical wrappers around `src/components/layouts/customer-layout.tsx`.
   - `src/app/[locale]/(provider)/layout.tsx` (`62` lines) and `src/app/[locale]/provider/layout.tsx` (`62` lines) are near-identical wrappers around `src/components/layouts/provider-layout.tsx`.
   - `src/app/[locale]/(admin)/layout.tsx` (`28` lines) is an unused route-group layout with only `.gitkeep` inside `(admin)/`, duplicated by the active `src/app/[locale]/admin/layout.tsx` (`51` lines).
3. **Three Separate Profile Completion Components:**
   - `src/features/users/components/profile-completion-card.tsx` (`149` lines)
   - `src/features/providers/components/provider-completion-card.tsx` (`146` lines)
   - `src/features/provider-dashboard/components/profile-completion.tsx` (`145` lines)
4. **Two Separate `RecentRequests` Components:**
   - `src/features/customer-dashboard/components/recent-requests.tsx` (`210` lines)
   - `src/features/provider-dashboard/components/recent-requests.tsx` (`203` lines)
5. **Duplicated Category Management Actions:**
   - `src/features/categories/actions.ts` (`539` lines) vs. `src/features/admin/categories/actions/category-actions.ts` (`1,853` lines).
6. **Duplicated Initials Extraction Helpers:**
   - `getProfileInitials` in `src/features/users/utils.ts`, `getInitials` in `src/components/navigation/user-menu.tsx`, and `getContactInitials` in `src/features/providers/lib/contact-visibility.ts`.

### 10.3 Large / Overly Complex Files (>650 Lines)
Several files combine data-access fallback layers, type coercion, and large UI trees in a single module:
- `src/features/admin/categories/actions/category-actions.ts` (**1,853 lines**)
- `src/features/search/utils.ts` (**1,824 lines**)
- `src/features/admin/categories/components/category-table.tsx` (**1,348 lines**)
- `src/features/providers/components/provider-profile-form.tsx` (**987 lines**)
- `src/features/admin/users/actions/user-management-actions.ts` (**982 lines**)
- `src/features/services/components/service-form.tsx` (**952 lines**)
- `src/features/requests/actions/request-actions.ts` (**935 lines**)
- `src/features/providers/components/public-provider-profile.tsx` (**912 lines**)
- `src/features/admin/categories/components/subcategory-manager.tsx` (**880 lines**)
- `src/features/search/components/unified-search-view.tsx` (**871 lines**)
- `src/features/services/actions.ts` (**846 lines**)
- `src/features/providers/queries.ts` (**751 lines**)
- `src/features/admin/users/components/user-details.tsx` (**711 lines**)
- `src/features/portfolio/actions/portfolio-actions.ts` (**686 lines**)
- `src/features/admin/users/components/user-table.tsx` (**685 lines**)
- `src/features/users/components/profile-edit-form.tsx` (**683 lines**)
- `src/features/providers/actions.ts` (**680 lines**)

### 10.4 TypeScript & Data-Layer Bypass (`as unknown as` / `any` Table Helpers)
- Whilst `npm run typecheck` (`tsc --noEmit`) passes with `0` errors under `strict: true` and `noUncheckedIndexedAccess: true`, **later feature modules bypass `src/types/database.ts` (`Database` generic on `SupabaseClient<Database>`)**:
  - `src/features/requests/actions/request-actions.ts`, `src/features/requests/actions/request-status-actions.ts`, `src/features/portfolio/actions/portfolio-actions.ts`, `src/features/reviews/actions/review-actions.ts`, `src/features/notifications/actions/notification-actions.ts`, `src/features/admin/users/actions/user-management-actions.ts`, and `src/features/admin/categories/actions/category-actions.ts` use helper functions like `getServiceRequestsTable(supabase: any)` or `supabase as unknown as { from: ... }` because `src/types/database.ts` (`572` lines) was not updated with table definitions for `portfolio_items`, `reviews`, `service_requests`, `request_status_history`, `notifications`, `admin_roles`, and `admin_audit_logs`!

### 10.5 Performance Issues
1. **Middleware Database Query on Protected Requests (`src/lib/supabase/middleware.ts:152` & `src/proxy.ts:95`):**
   - Every navigation to a protected route runs `supabase.auth.getUser()` **plus** a `profiles` SELECT query in Edge Middleware, and for `/admin/*` routes `handleAdminProxy` runs `supabase.auth.getUser()` **a second time** plus parallel `profiles` and `admin_roles` SELECT queries, and then the page Server Component runs `requireAuthenticatedUser()` / `requireAdminAccess()` **a third time**.
2. **In-Memory Search Filtering & Pagination (`src/features/search/queries.ts`):**
   - Fetches up to `120` services and `120` providers on every search request, enriches them with profiles and reviews in memory, and slices the current page in JS.
3. **Unoptimized `<img>` Elements:**
   - Using raw `<img>` tags for Supabase Storage URLs bypasses Next.js image optimization.

---

## 11. Testing and Deployment Readiness

### 11.1 Executed Quality Gate Results
All checks below were actually executed against the current codebase on **2026-11-21**:

| Quality Check | Command Executed | Actual Result | Details |
|---|---|---|---|
| **TypeScript Check** | `npm run typecheck` (`tsc --noEmit`) | **PASSED (Exit Code 0)** | `0` type errors across all `303` source files and `11` E2E test files (`strict: true`, `noUncheckedIndexedAccess: true`). |
| **ESLint Check** | `npm run lint` (`eslint`) | **PASSED (Exit Code 0)** | `0` errors and `0` warnings across the entire workspace. Architectural import boundaries enforced. |
| **Production Build** | `npm run build` (`next build`) | **PASSED (Exit Code 0)** | Compiled in `13.9s`; generated all `58/58` static/SSG localized pages and dynamic SSR routes. Middleware bundle `109 kB`, shared First Load JS `103 kB`. |
| **Contact Visibility Unit Suite** | `node verify_contact_visibility.mts` | **PASSED (Exit Code 0)** | All `28` unit assertions passed (E.164 & Yemeni phone normalization, Arabic-Indic digits, landline WhatsApp omission, CRLF/script injection rejection, email validation, privacy flag enforcement) + `35/35` `ContactActions` i18n key parity. |
| **Playwright End-to-End Suite** | `PLAYWRIGHT_CHANNEL=chrome npx playwright test --reporter=list` | **PASSED (Exit Code 0): `149 passed, 61 skipped, 0 failed`** | `210` total tests across `desktop-chromium` (`1280×800`) and `mobile-chromium` (`Pixel 5` `393×851`) in `3.5m` against the live production server (`next start`). |

### 11.2 Playwright E2E Coverage Breakdown (Executed vs. Skipped)
- **Executed & Passed (`149` tests):**
  - Public homepage (`/ar`, `/en`), hero CTAs, scoped search navigation, `/search` query & empty states, `/categories`, `/providers`, `/services`.
  - Unknown provider slug, unknown/malformed service ID (`404 — Page Not Found` UI + `noindex` meta tag), and unmatched localized routes (`/en/this-route-does-not-exist`, `/ar/this-route-does-not-exist` returning HTTP `404` in the active locale).
  - Login, register, and forgot-password form rendering, label associations, empty-submit validation, and invalid-credential error alert.
  - Guest route protection across all 12 customer/provider routes and 4 admin routes in both English and Arabic (preserving `next`).
  - Zero horizontal overflow across 5 public routes × 2 locales × 2 viewports (desktop & mobile), `lang`/`dir` attributes, keyboard `Tab` focus ring visibility, accessible names on all buttons/searchboxes, `img[alt]`, and `prefers-reduced-motion: reduce` immediate `opacity: 1` visibility.
  - Baseline HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `Strict-Transport-Security`, no `X-Powered-By`), client HTML/JS bundle scan proving zero `SUPABASE_SERVICE_ROLE_KEY` / `sb_secret_` / `service_role` JWT exposure, `/.env*` 404 protection, and open-redirect protection.
- **Skipped / Not Executed (`61` tests — explicitly skipped via `test.skip`, never falsely passed):**
  - Authenticated Customer, Provider, and Admin workspace specs and the serial 10-step request → status updates → notification → review journey (`E2E_CUSTOMER_*`, `E2E_PROVIDER_*`, `E2E_ADMIN_*`, `E2E_SERVICE_ID`, and `E2E_ALLOW_WRITES=1` are not configured in this environment).
  - Opening a live provider profile or service detail card from the directory (skipped because the connected remote Supabase database currently has `0` published providers and `0` published services).
  - Desktop keyboard `Tab` traversal on the `mobile-chromium` project (`1` test).

### 11.3 Remaining Deployment Blockers
1. **Unapplied Database Migrations `20261110000024_admin_roles.sql` and `025_user_account_status.sql` on the Remote Supabase Project** (tables `public.admin_roles` and `public.admin_audit_logs` are currently missing on the remote DB).
2. **Migration File Ordering Hazard (`024_admin_roles.sql` duplicate and `025_user_account_status.sql` prefix)** must be resolved or executed in explicit manual order (documented in `docs/DEPLOYMENT.md`).
3. **Disconnected Review UI (`ProviderReviews` / `ReviewForm` not mounted)** blocks customers from submitting reviews through the UI after a request is completed.
4. **`profiles_select_own_or_staff` RLS vs. Opt-In Contact Visibility** blocks external visitors from reading a provider's opted-in public phone/WhatsApp/email (and blocks providers from reading an accepted request customer's opted-in phone/email).
5. **Guest Login Redirect Drops `?serviceId=...` Query Parameter** in `src/lib/supabase/middleware.ts:169`.
6. **Staging E2E Verification with Authenticated Accounts (`E2E_ALLOW_WRITES=1`)** must be run once migrations `024`/`025` are applied and test accounts are provisioned.

---

## 12. Recommended Improvements

### A. Critical (Must Fix Before Production Launch)

#### A1. Apply Pending Migrations `20261110000024` & `025` and Fix Migration Naming
- **Problem:** Live verification showed `public.admin_roles` and `public.admin_audit_logs` return HTTP 404 (`PGRST205`) on the connected remote Supabase database. Additionally, `024_admin_roles.sql` is a byte-identical duplicate of `20261110000024_admin_roles.sql`, `025_user_account_status.sql` sorts lexically before `20261110000001_*`, and `supabase/full_setup.sql` is empty (0 bytes).
- **Why It Matters:** Without `024` and `025` applied, admin account suspensions cannot write to `admin_audit_logs`, the `admin_list_users` / `admin_get_user_detail` / `admin_set_user_account_status` RPCs do not exist, and running `supabase db push` on a fresh database will fail.
- **Proposed Solution:** Delete duplicate `supabase/migrations/024_admin_roles.sql`, rename `supabase/migrations/025_user_account_status.sql` to `supabase/migrations/20261110000025_user_account_status.sql`, delete or populate `supabase/full_setup.sql`, and apply migrations `24` and `25` to the remote Supabase database.
- **Priority:** **P0 — Blocker**
- **Affected Files:** `supabase/migrations/024_admin_roles.sql`, `supabase/migrations/025_user_account_status.sql`, `supabase/full_setup.sql`.

#### A2. Mount `ProviderReviews` (`ReviewForm`) so Customers Can Submit Reviews on Completed Requests
- **Problem:** `src/features/providers/components/provider-reviews.tsx` and the entire `src/features/reviews/*` module are implemented and tested against DB triggers, but are **never imported** in `src/features/providers/components/public-provider-profile.tsx` or `src/features/requests/components/request-details.tsx`.
- **Why It Matters:** Step 10 of the core marketplace journey (*"Customer reviews the completed service"*) cannot be performed by users in the browser because no *"Write a Review"* button exists in the rendered UI.
- **Proposed Solution:** Replace the static inline review list in `src/features/providers/components/public-provider-profile.tsx` (lines 713–815) with `<ProviderReviews />` (passing `canReview`, `currentUserId`, and `serviceRequestId` resolved in `getPublicProviderProfileBySlug` for any completed unreviewed request by the current user), and add a *"Leave a Review"* CTA on `src/features/requests/components/request-details.tsx` when `role === "customer" && status === "completed"`.
- **Priority:** **P0 — Blocker**
- **Affected Files:** `src/features/providers/components/public-provider-profile.tsx`, `src/features/providers/queries.ts`, `src/features/requests/components/request-details.tsx`, `src/features/providers/components/provider-reviews.tsx`.

#### A3. Provide a Privacy-Safe RPC or View for Opted-In Public Contact Fields
- **Problem:** `public.profiles` has RLS policy `profiles_select_own_or_staff`, so when `src/features/providers/queries.ts:281`, `src/features/services/queries.ts:411`, and `src/features/requests/actions/request-actions.ts:153,197` query `profiles` (`phone, contact_email, is_phone_visible, is_email_visible`) under an anonymous or non-staff user session, PostgreSQL returns `0` rows.
- **Why It Matters:** Even when a provider explicitly turns on `is_phone_visible = true` or `is_email_visible = true` (or a customer shares their phone on an accepted request), the UI always shows the *"keeps their direct phone number and email private"* fallback to other users.
- **Proposed Solution:** Add a `SECURITY DEFINER` PostgreSQL function (or extend `public.public_profiles` with conditional `CASE WHEN is_phone_visible THEN phone ELSE NULL END AS public_phone` and `CASE WHEN is_email_visible THEN contact_email ELSE NULL END AS public_contact_email`) that returns contact fields **only** when `is_phone_visible = true` / `is_email_visible = true` (or when an active accepted/in-progress/completed request exists between caller and target).
- **Priority:** **P0 — Critical Functional Bug**
- **Affected Files:** `supabase/migrations/20261110000006_user_profile_management_and_storage.sql` (new migration), `src/features/providers/queries.ts`, `src/features/services/queries.ts`, `src/features/requests/actions/request-actions.ts`.

#### A4. Preserve Query Parameters (`?serviceId=...`) Across Guest Login Redirects
- **Problem:** In `src/lib/supabase/middleware.ts:169`, when an unauthenticated visitor navigates to `/en/customer/requests/new?serviceId=<uuid>`, middleware sets `loginUrl.searchParams.set("next", pathnameWithoutLocale)` without `request.nextUrl.search`.
- **Why It Matters:** A guest clicking **Request This Service** on `/services/[id]` is asked to sign in, and after signing in is sent to `/en/customer/requests/new` without `serviceId`, hitting an error screen instead of the request form.
- **Proposed Solution:** Append `request.nextUrl.search` to `pathnameWithoutLocale` when setting `next` in `src/lib/supabase/middleware.ts:169`, and allow query strings on internal relative paths in `sanitizeRedirectPath()` (`src/lib/supabase/middleware.ts:62-91`).
- **Priority:** **P0 — Critical Conversion Funnel Bug**
- **Affected Files:** `src/lib/supabase/middleware.ts`, `src/features/authentication/utils.ts`.

#### A5. Unexport Internal Notification Creation Functions from `"use server"`
- **Problem:** `createNotificationAction`, `notifyNewRequestReceivedAction`, and `notifyRequestStatusChangedAction` are exported from `src/features/notifications/actions/notification-actions.ts` (`"use server"`), making them public POST endpoints callable by any authenticated participant, even though PostgreSQL trigger `trg_service_requests_notify` already creates all request notifications inside the DB transaction.
- **Why It Matters:** Allows an authenticated user to spam arbitrary notification titles/messages to a counterparty's notification inbox.
- **Proposed Solution:** Remove `createNotificationAction`, `notifyNewRequestReceivedAction`, and `notifyRequestStatusChangedAction` from the `"use server"` exports in `src/features/notifications/actions/notification-actions.ts` and rely exclusively on the database trigger `handle_service_request_notification()`.
- **Priority:** **P1 — Security Hardening**
- **Affected Files:** `src/features/notifications/actions/notification-actions.ts`.

---

### B. Important (Architecture, UX, Missing Admin Verification & Performance)

#### B1. Build Admin Provider & Qualification Verification Controls
- **Problem:** `provider_profiles.verification_status` (`unverified`/`pending`/`verified`/`rejected`) and `qualifications.verification_status` + `provider-documents` private uploads exist in the database and public UI badges, but administrators have no UI in `/admin/users/[id]` to view uploaded qualification documents (via signed storage URLs) or toggle verification status.
- **Why It Matters:** No provider or qualification can ever become `"verified"` through the application UI without manual SQL queries.
- **Proposed Solution:** Add a verification review panel to `src/features/admin/users/components/user-details.tsx` allowing admins to generate short-lived signed URLs (`supabase.storage.from("provider-documents").createSignedUrl(...)`) for qualification documents and approve/reject provider and qualification verification status with audit logging.
- **Priority:** **P1 — High Product Value**
- **Affected Files:** `src/features/admin/users/components/user-details.tsx`, `src/features/admin/users/actions/user-management-actions.ts`.

#### B2. Consolidate Duplicate Customer (`/account` vs `/customer/dashboard`) and Provider (`/workspace` vs `/provider/dashboard`) Home Pages
- **Problem:** Customers have two competing overview routes (`/account` and `/customer/dashboard`), and providers have two competing overview routes (`/workspace` and `/provider/dashboard`). Furthermore, availability and publication switches live on `/workspace` but are missing from `/provider/dashboard`.
- **Why It Matters:** Splits navigation and confuses users after login.
- **Proposed Solution:** Make `/customer/dashboard` and `/provider/dashboard` the canonical workspace home pages, surface the `isAvailable` / `isPublished` switches directly inside `ProviderDashboard`, and turn `/account` and `/workspace` into redirects to `/customer/dashboard` and `/provider/dashboard`.
- **Priority:** **P1 — UX Cohesion**
- **Affected Files:** `src/app/[locale]/(customer)/account/page.tsx`, `src/app/[locale]/(provider)/workspace/page.tsx`, `src/features/provider-dashboard/components/provider-dashboard.tsx`, `src/lib/constants/index.ts`.

#### B3. Regenerate `src/types/database.ts` to Cover All 14 Tables & 3 RPCs
- **Problem:** `src/types/database.ts` only includes the initial T-005/T-009 tables, forcing 7 feature modules (`requests`, `portfolio`, `reviews`, `notifications`, `admin/users`, `admin/categories`) to cast the Supabase client to `any` or `unknown`.
- **Why It Matters:** Loses compile-time SQL column verification on the newer half of the database schema.
- **Proposed Solution:** Update `src/types/database.ts` with full row/insert/update types for `portfolio_items`, `reviews`, `service_requests`, `request_status_history`, `notifications`, `admin_roles`, `admin_audit_logs`, and the 3 admin RPCs, then remove all `eslint-disable-next-line @typescript-eslint/no-explicit-any` table wrapper casts.
- **Priority:** **P1 — Type Safety & Maintainability**
- **Affected Files:** `src/types/database.ts`, `src/features/requests/actions/*.ts`, `src/features/portfolio/actions/portfolio-actions.ts`, `src/features/reviews/actions/review-actions.ts`, `src/features/notifications/actions/notification-actions.ts`, `src/features/admin/**`.

#### B4. Deduplicate Middleware Auth Calls & Move Search Pagination to SQL
- **Problem:** Navigating to `/admin/*` triggers `supabase.auth.getUser()` and `profiles` queries twice in middleware (`updateSessionAndEnforceAuth` + `handleAdminProxy`) and once in `requireAdminAccess()`. Meanwhile, `executeMarketplaceSearch` (`src/features/search/queries.ts`) pulls up to 120 rows per table into Node memory.
- **Why It Matters:** Multiplies database round-trips on every page load (noticeable over high-latency connections in Yemen) and caps search scalability at 120 items.
- **Proposed Solution:** Pass the already-verified user & profile from `updateSessionAndEnforceAuth` into `handleAdminProxy` via request headers/context instead of re-querying Supabase in `src/proxy.ts`, and push search filtering/pagination into a PostgreSQL query or RPC using the existing `pg_trgm` GIN indexes.
- **Priority:** **P2 — Performance**
- **Affected Files:** `src/middleware.ts`, `src/lib/supabase/middleware.ts`, `src/proxy.ts`, `src/features/search/queries.ts`.

---

### C. Optional (Post-MVP Enhancements)

1. **Adopt `next/image` with Supabase Storage Remote Pattern (`next.config.ts`)**: Configure `images.remotePatterns` for the Supabase project hostname and replace raw `<img>` tags in `ServiceCard`, `PublicServiceDetail`, `PortfolioCard`, and `AvatarUploadField`.
2. **Add a Keyboard "Skip to Main Content" Link**: Add a visually-hidden focusable skip link at the top of `src/app/[locale]/layout.tsx` targeting `main`.
3. **Provider Reply to Customer Reviews**: `PublicProviderProfile` (`line 798`) already renders `rev.providerReply` if present, but `public.reviews` has no `provider_reply` column yet.
4. **Email / Push Notifications on Request Status Changes**: Currently notifications are in-app only (`public.notifications` polled when opening `NotificationBell`); add optional email/WhatsApp webhook notifications via Supabase Edge Functions.

---

### D. Remove or Simplify (Dead Code, Redundancies & Overcomplication)

1. **Delete 5 Dead / Superseded Files Immediately**:
   - `src/components/layout/public-header.tsx` (superseded by `src/components/layouts/public-header.tsx`)
   - `src/components/layout/public-footer.tsx` (superseded by `src/components/layouts/public-footer.tsx`)
   - `src/features/categories/actions.ts` (539 lines of unused admin category actions superseded by `src/features/admin/categories/actions/category-actions.ts`)
   - `src/lib/i18n/index.ts` and `src/types/i18n.ts` (unreferenced files)
   - `src/app/[locale]/(admin)/layout.tsx` and `src/app/[locale]/(admin)/.gitkeep` (empty unused route group)
   - `supabase/migrations/024_admin_roles.sql` (exact duplicate of `20261110000024_admin_roles.sql`) and empty `supabase/full_setup.sql`
2. **Unify Duplicate Layout Wrappers & Completion Cards**:
   - Merge `(customer)/layout.tsx` and `customer/layout.tsx` into one route group; merge `(provider)/layout.tsx` and `provider/layout.tsx` into one route group.
   - Consolidate `src/components/shared/language-switcher.tsx` into `src/components/navigation/language-switcher.tsx`.
   - Consolidate the 3 profile completion card components into a single shared component.
3. **Remove Unimplemented Route Constants & "Future Admin Modules" UI Clutter**:
   - Remove `ROUTES.customer.favorites` (`/account/favorites`) and `ROUTES.provider.reviews` (`/workspace/reviews`) from `src/lib/constants/index.ts` until implemented.
   - Hide or remove the 5 non-functional *"Future Admin Modules — Upcoming"* cards on `src/features/admin/components/admin-overview.tsx` (lines 266–352) for the MVP launch.

---

## 13. Final Executive Summary

### 13.1 Ten-Point Executive Summary
1. **What Masarak Currently Is:** A bilingual (Arabic RTL & English LTR) full-stack local services and skills marketplace for Yemen built with Next.js 15.5 App Router, React 19, TypeScript 5, Tailwind CSS v4 ("Warm Earth" design system with Lemonada typography), and Supabase (Auth, PostgreSQL with RLS, and Storage).
2. **What Has Actually Been Completed:** Tasks T-001 through T-029 produced `303` source files (`56,864` lines of code), a full bilingual public discovery experience (homepage, unified search, advanced filters, categories, provider profiles, service details, privacy-gated phone/WhatsApp/email actions), unified-account authentication, personal & provider profile editors with 4 storage buckets, service & portfolio CRUD, a database-enforced service request & status history lifecycle, trigger-driven in-app notifications, customer/provider/admin dashboards, admin user suspension & category management, and a 210-test Playwright E2E suite.
3. **Total Number of Existing Pages and Routes:** **26 page routes (`page.tsx`)** + **1 HTTP Route Handler (`/auth/callback/route.ts`)** + **10 layouts** + **2 not-found pages** + **4 loading boundaries** + **4 error boundaries**, compiling into **58 localized routes** across `/ar` and `/en`.
4. **Total Number of Database Tables:** **14 tables** (`locations`, `categories`, `subcategories`, `profiles`, `provider_profiles`, `services`, `qualifications`, `portfolio_items`, `reviews`, `service_requests`, `request_status_history`, `notifications`, `admin_roles`, `admin_audit_logs`), **2 views** (`public_profiles`, `public_qualifications`), **7 custom enums**, and **4 storage buckets** (`avatars`, `provider-documents`, `service-images`, `portfolio`). *(12 tables and 2 views are live on the connected remote Supabase DB; `admin_roles` and `admin_audit_logs` await execution of migrations `24` and `25`).*
5. **Main Technologies and Frameworks:** Next.js `15.5.29` (App Router, RSC, Server Actions, Edge Middleware), React `19.1.0`, TypeScript `5`, Tailwind CSS `4`, Radix UI primitives (`12` packages), `next-intl` `4.14.9`, `@supabase/supabase-js` `2.119.0`, `@supabase/ssr` `0.12.7`, `motion` `14.11.1`, `react-hook-form` `7.91.0`, `zod` `3.25.76`, ESLint `9`, and `@playwright/test` `1.65.1`.
6. **Main Implemented Workflows:** (1) Unified account registration/login/recovery & profile editing; (2) Provider onboarding, qualification uploads & completeness-gated publishing; (3) Service creation & management; (4) Portfolio management; (5) Marketplace search & multi-filter discovery; (6) Service request submission & provider status lifecycle (`pending → accepted/rejected → in_progress → completed/cancelled`); (7) Automated DB-triggered notifications; (8) Admin platform metrics, user suspension/reactivation, and category/subcategory CRUD with service reassignment.
7. **Most Serious Technical Problems:**
   - **P0:** Migrations `20261110000024_admin_roles.sql` and `025_user_account_status.sql` are not yet applied on the remote Supabase project (`admin_roles` and `admin_audit_logs` return HTTP 404), and `024_*`/`025_*` filenames break lexicographical migration ordering.
   - **P0:** The review submission UI (`ProviderReviews` / `ReviewForm` in `src/features/reviews/*`) is completely unmounted from `public-provider-profile.tsx` and `request-details.tsx`, leaving customers unable to submit reviews in the browser.
   - **P0:** `profiles_select_own_or_staff` RLS prevents external visitors and counterparties from reading opted-in public phone/WhatsApp/email contact fields on `public.profiles`.
   - **P0:** Middleware guest redirect strips `?serviceId=...` when redirecting `/customer/requests/new?serviceId=...` to `/login`.
8. **Most Important Missing Features:** Interactive review submission button/modal on completed requests and provider profiles; Admin UI to inspect `provider-documents` and approve provider/qualification `verification_status`; seeded or initial published providers/services in the target database.
9. **Unnecessary Features or Technical Complexity:** `13` unreferenced files in `src/`, duplicate category admin actions (`src/features/categories/actions.ts`), duplicate workspace pages (`/account` vs `/customer/dashboard`; `/workspace` vs `/provider/dashboard`), duplicate layout files, duplicate DB columns (`location_id` vs `city`/`area`; `delivery_mode` vs `delivery_type`; `is_active` vs `status`/`account_status`), and publicly exported notification-creation server actions that duplicate DB triggers.
10. **Overall Readiness for Launch:** **~85% Ready (Conditional Go — requires resolving the 4 P0 items in Section 12.A before public traffic).** Build, TypeScript, ESLint, security headers, secret isolation, bilingual RTL/LTR rendering, and 149 desktop/mobile E2E checks pass cleanly.

---

### 13.2 Recommended MVP Launch Scope
- **Include in MVP Launch:** Unified customer/provider account, personal & provider profiles, categories & specializations, service listings, portfolio showcase, unified search & filters, privacy-safe contact links (`tel:`, `wa.me`, `mailto:`), service request lifecycle + notifications, customer reviews on completed requests (once mounted), customer & provider dashboards, and admin user status + category management.
- **Defer Post-MVP:** Saved favorites (`/account/favorites`), internal chat/messaging, online payment processing, map/geolocation coordinate rendering, automated dispute mediation, and separate moderator console.

### 13.3 Proposed Phased Improvement Roadmap
- **Phase 1 — Pre-Launch Blockers (1–2 Days):**
  1. Clean up migration filenames (`024` duplicate, rename `025` to `20261110000025_user_account_status.sql`) and apply migrations `24` and `25` to the remote Supabase database.
  2. Mount `ProviderReviews` (`ReviewForm`) in `PublicProviderProfile` and `RequestDetails` (and mount `ProviderPortfolio` in `PublicProviderProfile`).
  3. Add a `SECURITY DEFINER` RPC or `public_profiles` view extension exposing `phone`/`contact_email` strictly when `is_phone_visible = true` / `is_email_visible = true`.
  4. Preserve `request.nextUrl.search` (`?serviceId=...`) in `src/lib/supabase/middleware.ts` guest login redirects.
  5. Unexport `createNotificationAction` / `notify*` from `"use server"` in `notification-actions.ts`.
  6. Run the full authenticated + write-enabled Playwright E2E suite (`E2E_ALLOW_WRITES=1`) against staging.
- **Phase 2 — Admin Verification & UX Consolidation (2–3 Days):**
  1. Add Admin Provider & Qualification Verification approval controls + signed document preview in `/admin/users/[id]`.
  2. Consolidate `/account` → `/customer/dashboard` and `/workspace` → `/provider/dashboard` (moving availability/publication toggles onto `ProviderDashboard`).
  3. Remove the 5 dead files (`src/components/layout/public-header.tsx`, `public-footer.tsx`, `src/features/categories/actions.ts`, `src/lib/i18n/index.ts`, `src/types/i18n.ts`) and regenerate `src/types/database.ts`.
- **Phase 3 — Performance & Hardening (Post-Launch):**
  1. Deduplicate middleware Supabase queries (`src/lib/supabase/middleware.ts` + `src/proxy.ts`) and move search pagination to SQL.
  2. Configure `next/image` remote patterns for Supabase Storage and add a nonce-based `Content-Security-Policy`.

### 13.4 Open Questions & Decisions Requiring Product Owner Approval
1. **Customer Contact Sharing Policy on Requests:** Should a customer's phone number (`is_phone_visible = true`) be visible to the assigned provider **only** after the provider accepts the request (current UI rule in `RequestContactSummary`), or also while the request is `pending`?
2. **Provider Verification Requirement:** Can unverified providers (`verification_status = 'unverified'`) publish services and receive customer requests immediately upon 100% profile completion (current implementation), or should admin verification be required before a provider profile goes public?
3. **Workspace URL Consolidation:** Do you approve redirecting legacy `/[locale]/account` to `/[locale]/customer/dashboard` and legacy `/[locale]/workspace` to `/[locale]/provider/dashboard` so each role has a single canonical dashboard?
4. **Remote Database Migration Authorization:** Do you authorize applying migrations `20261110000024_admin_roles.sql` and `025_user_account_status.sql` to the connected remote Supabase project and promoting the initial administrator account?
